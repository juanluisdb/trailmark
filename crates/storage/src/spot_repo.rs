use std::str::FromStr;

use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension, Row, TransactionBehavior};
use time::OffsetDateTime;

use domain::{
    CreateSpotInput, DomainError, ListSpotsFilter, LngFilter, Paginated, PatchField, Spot,
    SpotDetail, SpotId, SpotStatus, SpotSummary, UpdateSpotInput, build_fts_query,
};

use crate::link_repo::fetch_links_for_spot;
use crate::list_repo::{fetch_list_ids_for_spot, fetch_list_ids_for_spots};
use crate::visit_repo::{fetch_visit_aggregates_for_spots, fetch_visits_for_spot};
use crate::{Storage, StorageError, format_rfc3339, parse_rfc3339};

impl Storage {
    pub async fn create_spot(&self, input: CreateSpotInput) -> Result<SpotDetail, StorageError> {
        self.run(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let id = SpotId::new();
            let now = OffsetDateTime::now_utc();
            let now_str = format_rfc3339(now)?;
            tx.execute(
                "INSERT INTO spots (id, title, location_label, lat, lng, status, summary, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                rusqlite::params![
                    id.to_string(),
                    input.title.as_str(),
                    input.location_label.as_deref(),
                    input.coords.lat,
                    input.coords.lng,
                    input.status.as_str(),
                    input.summary.as_deref(),
                    now_str,
                    now_str,
                ],
            )?;
            tx.execute(
                "INSERT INTO spots_fts (spot_id, title, location_label, summary) VALUES (?1, ?2, ?3, ?4)",
                rusqlite::params![
                    id.to_string(),
                    input.title.as_str(),
                    input.location_label.as_deref().unwrap_or(""),
                    input.summary.as_deref().unwrap_or(""),
                ],
            )?;
            let detail = fetch_spot_detail(&tx, id)?
                .ok_or_else(|| StorageError::Internal("inserted spot missing".into()))?;
            tx.commit()?;
            Ok(detail)
        })
        .await
    }

    pub async fn get_spot(&self, id: SpotId) -> Result<SpotDetail, StorageError> {
        self.run(move |conn| {
            fetch_spot_detail(conn, id)?
                .ok_or_else(|| DomainError::NotFound(format!("spot {id}")).into())
        })
        .await
    }

    pub async fn list_spots(
        &self,
        filter: ListSpotsFilter,
    ) -> Result<Paginated<SpotSummary>, StorageError> {
        self.run(move |conn| {
            let limit = ListSpotsFilter::normalized_limit(Some(filter.limit));
            let mut clauses: Vec<String> = Vec::new();
            let mut params: Vec<Value> = Vec::new();

            if let Some(bbox) = filter.bbox {
                clauses.push("s.lat BETWEEN ? AND ?".into());
                params.push(Value::Real(bbox.min_lat));
                params.push(Value::Real(bbox.max_lat));
                match bbox.lng {
                    LngFilter::All => {}
                    LngFilter::Between { min, max } => {
                        clauses.push("s.lng BETWEEN ? AND ?".into());
                        params.push(Value::Real(min));
                        params.push(Value::Real(max));
                    }
                    LngFilter::Wrapped { min, max } => {
                        clauses.push("(s.lng >= ? OR s.lng <= ?)".into());
                        params.push(Value::Real(min));
                        params.push(Value::Real(max));
                    }
                }
            }

            if let Some(status) = filter.status {
                clauses.push("s.status = ?".into());
                params.push(Value::Text(status.as_str().to_string()));
            }

            if let Some(list_id) = filter.list_id {
                clauses.push(
                    "EXISTS (SELECT 1 FROM spot_lists sl WHERE sl.spot_id = s.id AND sl.list_id = ?)"
                        .into(),
                );
                params.push(Value::Text(list_id.to_string()));
            }

            if let Some(raw_q) = filter.query.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                let Some(fts_q) = build_fts_query(raw_q) else {
                    return Ok(Paginated {
                        items: vec![],
                        next_cursor: None,
                    });
                };
                clauses.push(
                    "s.id IN (
                        SELECT spot_id FROM spots_fts WHERE spots_fts MATCH ?
                        UNION
                        SELECT spot_id FROM visits_fts WHERE visits_fts MATCH ?
                    )"
                    .into(),
                );
                params.push(Value::Text(fts_q.clone()));
                params.push(Value::Text(fts_q));
            }

            if let Some(cursor) = filter.cursor {
                clauses.push("s.id < ?".into());
                params.push(Value::Text(cursor.to_string()));
            }

            let where_sql = if clauses.is_empty() {
                String::new()
            } else {
                format!("WHERE {}", clauses.join(" AND "))
            };

            params.push(Value::Integer(i64::from(limit) + 1));

            let sql = format!(
                "SELECT s.id, s.title, s.location_label, s.lat, s.lng, s.status, s.summary, s.created_at, s.updated_at
                 FROM spots s
                 {where_sql}
                 ORDER BY s.id DESC
                 LIMIT ?"
            );

            let mut stmt = conn.prepare(&sql)?;
            let mut rows = stmt.query(rusqlite::params_from_iter(params.iter()))?;
            let mut spots = Vec::new();
            while let Some(row) = rows.next()? {
                spots.push(row_to_spot(row)?);
            }

            let next_cursor = if spots.len() > limit as usize {
                spots.truncate(limit as usize);
                spots.last().map(|s| s.id.to_string())
            } else {
                None
            };

            let spot_ids: Vec<SpotId> = spots.iter().map(|s| s.id).collect();
            let mut list_map = fetch_list_ids_for_spots(conn, &spot_ids)?;
            let visit_map = fetch_visit_aggregates_for_spots(conn, &spot_ids)?;

            let items = spots
                .into_iter()
                .map(|spot| {
                    let list_ids = list_map.remove(&spot.id).unwrap_or_default();
                    let agg = visit_map.get(&spot.id).copied().unwrap_or_default();
                    SpotSummary {
                        id: spot.id,
                        title: spot.title,
                        location_label: spot.location_label,
                        lat: spot.lat,
                        lng: spot.lng,
                        status: spot.status,
                        summary: spot.summary,
                        list_ids,
                        visit_count: agg.count,
                        last_rating: agg.last_rating,
                        created_at: spot.created_at,
                        updated_at: spot.updated_at,
                    }
                })
                .collect();

            Ok(Paginated { items, next_cursor })
        })
        .await
    }

    pub async fn update_spot(
        &self,
        id: SpotId,
        input: UpdateSpotInput,
    ) -> Result<SpotDetail, StorageError> {
        self.run(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let current = fetch_spot_by_id(&tx, id)?
                .ok_or_else(|| DomainError::NotFound(format!("spot {id}")))?;

            let title = input
                .title
                .as_ref()
                .map(|t| t.as_str())
                .unwrap_or(current.title.as_str());
            let location_label = match input.location_label {
                PatchField::Missing => current.location_label.clone(),
                PatchField::Null => None,
                PatchField::Value(v) => Some(v),
            };
            let lat = input.coords.map(|c| c.lat).unwrap_or(current.lat);
            let lng = input.coords.map(|c| c.lng).unwrap_or(current.lng);
            let status = input.status.unwrap_or(current.status);
            let summary = match input.summary {
                PatchField::Missing => current.summary.clone(),
                PatchField::Null => None,
                PatchField::Value(v) => Some(v),
            };
            let now_str = format_rfc3339(OffsetDateTime::now_utc())?;

            tx.execute(
                "UPDATE spots
                 SET title = ?1, location_label = ?2, lat = ?3, lng = ?4, status = ?5, summary = ?6, updated_at = ?7
                 WHERE id = ?8",
                rusqlite::params![
                    title,
                    location_label.as_deref(),
                    lat,
                    lng,
                    status.as_str(),
                    summary.as_deref(),
                    now_str,
                    id.to_string(),
                ],
            )?;
            tx.execute(
                "DELETE FROM spots_fts WHERE spot_id = ?1",
                [id.to_string()],
            )?;
            tx.execute(
                "INSERT INTO spots_fts (spot_id, title, location_label, summary) VALUES (?1, ?2, ?3, ?4)",
                rusqlite::params![
                    id.to_string(),
                    title,
                    location_label.as_deref().unwrap_or(""),
                    summary.as_deref().unwrap_or("")
                ],
            )?;

            let detail = fetch_spot_detail(&tx, id)?
                .ok_or_else(|| StorageError::Internal("updated spot missing".into()))?;
            tx.commit()?;
            Ok(detail)
        })
        .await
    }

    pub async fn delete_spot(&self, id: SpotId) -> Result<(), StorageError> {
        self.run(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let affected = tx.execute("DELETE FROM spots WHERE id = ?1", [id.to_string()])?;
            if affected == 0 {
                return Err(DomainError::NotFound(format!("spot {id}")).into());
            }
            tx.execute("DELETE FROM spots_fts WHERE spot_id = ?1", [id.to_string()])?;
            tx.execute(
                "DELETE FROM visits_fts WHERE spot_id = ?1",
                [id.to_string()],
            )?;
            tx.commit()?;
            Ok(())
        })
        .await
    }
}

pub(crate) fn fetch_spot_by_id(
    conn: &Connection,
    id: SpotId,
) -> Result<Option<Spot>, StorageError> {
    conn.query_row(
        "SELECT id, title, location_label, lat, lng, status, summary, created_at, updated_at
         FROM spots WHERE id = ?1",
        [id.to_string()],
        row_to_spot,
    )
    .optional()
    .map_err(StorageError::from)
}

fn fetch_spot_detail(conn: &Connection, id: SpotId) -> Result<Option<SpotDetail>, StorageError> {
    let Some(spot) = fetch_spot_by_id(conn, id)? else {
        return Ok(None);
    };
    let list_ids = fetch_list_ids_for_spot(conn, id)?;
    let links = fetch_links_for_spot(conn, id)?;
    let visits = fetch_visits_for_spot(conn, id)?;
    Ok(Some(SpotDetail {
        spot,
        list_ids,
        links,
        visits,
    }))
}

fn row_to_spot(row: &Row<'_>) -> Result<Spot, rusqlite::Error> {
    let id_str: String = row.get(0)?;
    let status_str: String = row.get(5)?;
    let created_str: String = row.get(7)?;
    let updated_str: String = row.get(8)?;

    let id = SpotId::from_str(&id_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let status = SpotStatus::parse(&status_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(5, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let created_at = parse_rfc3339(&created_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(7, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let updated_at = parse_rfc3339(&updated_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(8, rusqlite::types::Type::Text, Box::new(e))
    })?;

    Ok(Spot {
        id,
        title: row.get(1)?,
        location_label: row.get(2)?,
        lat: row.get(3)?,
        lng: row.get(4)?,
        status,
        summary: row.get(6)?,
        created_at,
        updated_at,
    })
}

#[cfg(test)]
mod tests {
    use domain::{
        BBox, Coordinates, CreateLinkInput, CreateSpotInput, CreateVisitInput, DomainError,
        LinkKind, ListName, ListSpotsFilter, PatchField, Rating, SpotStatus, SpotTitle, SpotUrl,
        UpdateSpotInput, UpdateVisitInput, VisitDate, normalize_labels,
    };

    use crate::{Storage, StorageError};

    #[tokio::test]
    async fn bbox_returns_only_spots_inside_viewport_and_updates_on_move() {
        let storage = Storage::open_in_memory().unwrap();

        let pyrenees = storage
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Ordesa Valley").unwrap(),
                location_label: Some("Aragón, Spain".into()),
                coords: Coordinates::new(42.651, -0.055).unwrap(),
                status: SpotStatus::WantToGo,
                summary: Some("autumn beech forest".into()),
            })
            .await
            .unwrap();

        let _alps = storage
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Lago di Sorapis").unwrap(),
                location_label: Some("Veneto, Italy".into()),
                coords: Coordinates::new(46.512, 12.222).unwrap(),
                status: SpotStatus::WantToGo,
                summary: None,
            })
            .await
            .unwrap();

        let res = storage
            .list_spots(ListSpotsFilter {
                bbox: Some(BBox::parse("-1.0,42.0,1.0,43.0").unwrap()),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(res.items.len(), 1);
        assert_eq!(res.items[0].id, pyrenees.spot.id);

        storage
            .update_spot(
                pyrenees.spot.id,
                UpdateSpotInput {
                    coords: Some(Coordinates::new(40.0, -3.5).unwrap()),
                    ..Default::default()
                },
            )
            .await
            .unwrap();

        let after_move = storage
            .list_spots(ListSpotsFilter {
                bbox: Some(BBox::parse("-1.0,42.0,1.0,43.0").unwrap()),
                ..Default::default()
            })
            .await
            .unwrap();
        assert!(after_move.items.is_empty());
    }

    #[tokio::test]
    async fn patch_clears_summary_with_null_and_preserves_when_missing() {
        let storage = Storage::open_in_memory().unwrap();
        let created = storage
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Pedraforca").unwrap(),
                location_label: None,
                coords: Coordinates::new(42.239, 1.703).unwrap(),
                status: SpotStatus::WantToGo,
                summary: Some("classic scramble".into()),
            })
            .await
            .unwrap();

        let kept = storage
            .update_spot(
                created.spot.id,
                UpdateSpotInput {
                    status: Some(SpotStatus::Done),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(kept.spot.summary.as_deref(), Some("classic scramble"));
        assert_eq!(kept.spot.status, SpotStatus::Done);

        let cleared = storage
            .update_spot(
                created.spot.id,
                UpdateSpotInput {
                    summary: PatchField::Null,
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(cleared.spot.summary, None);
    }

    #[tokio::test]
    async fn links_derive_kind_reject_duplicates_and_cascade_on_spot_delete() {
        let storage = Storage::open_in_memory().unwrap();
        let spot = storage
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Peña Montañesa").unwrap(),
                location_label: None,
                coords: Coordinates::new(42.49, 0.2).unwrap(),
                status: SpotStatus::WantToGo,
                summary: None,
            })
            .await
            .unwrap();

        let link = storage
            .create_link(
                spot.spot.id,
                CreateLinkInput {
                    url: SpotUrl::parse("https://WWW.WIKILOC.COM/hiking-trails/pena-42").unwrap(),
                    title: Some("South ridge loop".into()),
                    labels: normalize_labels(vec![" loop ".into(), "LOOP".into()]).unwrap(),
                },
            )
            .await
            .unwrap();
        assert_eq!(link.kind, LinkKind::Wikiloc);
        assert_eq!(link.title.as_deref(), Some("South ridge loop"));
        assert_eq!(link.labels, vec!["loop"]);

        // Canonicalized duplicate URL on same spot -> Conflict
        let dup = storage
            .create_link(
                spot.spot.id,
                CreateLinkInput {
                    url: SpotUrl::parse("https://www.wikiloc.com/hiking-trails/pena-42").unwrap(),
                    title: None,
                    labels: vec![],
                },
            )
            .await;
        assert!(matches!(
            dup,
            Err(StorageError::Domain(DomainError::Conflict(_)))
        ));

        // Delete spot -> verify foreign_keys=ON actually cascaded spot_links!
        storage.delete_spot(spot.spot.id).await.unwrap();
        let orphan_count: i64 = storage
            .run(|conn| {
                conn.query_row("SELECT COUNT(*) FROM spot_links", [], |r| r.get(0))
                    .map_err(StorageError::from)
            })
            .await
            .unwrap();
        assert_eq!(orphan_count, 0);
    }

    #[tokio::test]
    async fn lists_enforce_unicode_uniqueness_and_many_to_many_membership() {
        let storage = Storage::open_in_memory().unwrap();
        let aragon = storage
            .create_list(ListName::parse("Aragón").unwrap())
            .await
            .unwrap();
        let dup = storage
            .create_list(ListName::parse("ARAGÓN").unwrap())
            .await;
        assert!(matches!(
            dup,
            Err(StorageError::Domain(DomainError::Conflict(_)))
        ));

        let autumn = storage
            .create_list(ListName::parse("Autumn").unwrap())
            .await
            .unwrap();

        let spot = storage
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Selva de Oza").unwrap(),
                location_label: None,
                coords: Coordinates::new(42.835, -0.71).unwrap(),
                status: SpotStatus::WantToGo,
                summary: None,
            })
            .await
            .unwrap();

        storage
            .add_spot_to_list(aragon.id, spot.spot.id)
            .await
            .unwrap();
        storage
            .add_spot_to_list(autumn.id, spot.spot.id)
            .await
            .unwrap();

        let in_aragon = storage
            .list_spots(ListSpotsFilter {
                list_id: Some(aragon.id),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(in_aragon.items.len(), 1);
        assert_eq!(in_aragon.items[0].list_ids.len(), 2);

        // Deleting one list keeps the spot intact in the other list.
        storage.delete_list(aragon.id).await.unwrap();
        let detail = storage.get_spot(spot.spot.id).await.unwrap();
        assert_eq!(detail.list_ids, vec![autumn.id]);
    }

    #[tokio::test]
    async fn visits_auto_promote_want_to_go_respect_archived_and_index_fts5_with_diacritics() {
        let storage = Storage::open_in_memory().unwrap();

        let active = storage
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Peña Telera GR-11").unwrap(),
                location_label: Some("Huesca, Spain".into()),
                coords: Coordinates::new(42.66, -0.35).unwrap(),
                status: SpotStatus::WantToGo,
                summary: Some("Aragón classic".into()),
            })
            .await
            .unwrap();

        let archived = storage
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Old Closed Trail").unwrap(),
                location_label: None,
                coords: Coordinates::new(42.1, 0.1).unwrap(),
                status: SpotStatus::Archived,
                summary: None,
            })
            .await
            .unwrap();

        let v1 = storage
            .create_visit(
                active.spot.id,
                CreateVisitInput {
                    visited_on: VisitDate::parse("2026-09-10").unwrap(),
                    rating: Some(Rating::new(4).unwrap()),
                    notes: "Loved the turquoise ibón at sunrise".into(),
                },
            )
            .await
            .unwrap();

        // Newer visit with NULL rating: last_rating should still deterministically report 4.
        let v2 = storage
            .create_visit(
                active.spot.id,
                CreateVisitInput {
                    visited_on: VisitDate::parse("2026-10-12").unwrap(),
                    rating: None,
                    notes: "Snowy ridge return".into(),
                },
            )
            .await
            .unwrap();

        let after = storage.get_spot(active.spot.id).await.unwrap();
        assert_eq!(after.spot.status, SpotStatus::Done);
        assert_eq!(after.visits.len(), 2);
        assert_eq!(after.visits[0].id, v2.id);

        // Archived spot must NOT be unarchived when logging a visit.
        storage
            .create_visit(
                archived.spot.id,
                CreateVisitInput {
                    visited_on: VisitDate::parse("2025-05-01").unwrap(),
                    rating: Some(Rating::new(2).unwrap()),
                    notes: "Trail washed out".into(),
                },
            )
            .await
            .unwrap();
        let archived_after = storage.get_spot(archived.spot.id).await.unwrap();
        assert_eq!(archived_after.spot.status, SpotStatus::Archived);

        // FTS5 diacritic-insensitive search across both spot title/summary AND visit notes + hyphenated query.
        let by_visit_note = storage
            .list_spots(ListSpotsFilter {
                query: Some("ibon".into()),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(by_visit_note.items.len(), 1);
        assert_eq!(by_visit_note.items[0].id, active.spot.id);
        assert_eq!(by_visit_note.items[0].visit_count, 2);
        assert_eq!(by_visit_note.items[0].last_rating, Some(4));

        let by_hyphen_and_accent = storage
            .list_spots(ListSpotsFilter {
                query: Some("Pena GR-11 Aragon".into()),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(by_hyphen_and_accent.items.len(), 1);
        assert_eq!(by_hyphen_and_accent.items[0].id, active.spot.id);

        // Clearing rating on v1 via PatchField::Null updates last_rating to None.
        storage
            .update_visit(
                v1.id,
                UpdateVisitInput {
                    rating: PatchField::Null,
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        let refreshed = storage
            .list_spots(ListSpotsFilter {
                query: Some("turquoise".into()),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(refreshed.items[0].last_rating, None);
    }

    #[tokio::test]
    async fn online_backup_preserves_spots_and_fts_cleanly() {
        let storage = Storage::open_in_memory().unwrap();
        let created = storage
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Aneto").unwrap(),
                location_label: None,
                coords: Coordinates::new(42.631, 0.656).unwrap(),
                status: SpotStatus::WantToGo,
                summary: Some("glacier summit".into()),
            })
            .await
            .unwrap();

        let tmp = std::env::temp_dir().join(format!("hiking-backup-{}.db", uuid::Uuid::now_v7()));
        storage.backup_to(tmp.clone()).await.unwrap();

        let restored = Storage::open_file(&tmp).unwrap();
        let fetched = restored.get_spot(created.spot.id).await.unwrap();
        assert_eq!(fetched.spot.title, "Aneto");

        let found = restored
            .list_spots(ListSpotsFilter {
                query: Some("glacier".into()),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(found.items.len(), 1);

        let _ = std::fs::remove_file(&tmp);
    }

    #[tokio::test]
    async fn pagination_antimeridian_fts_cleanup_sorted_lists_and_read_only_backup_errors() {
        let storage = Storage::open_in_memory().unwrap();

        let s1 = storage
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Fiji East").unwrap(),
                location_label: None,
                coords: Coordinates::new(-18.0, 178.0).unwrap(),
                status: SpotStatus::WantToGo,
                summary: Some("alpha summary".into()),
            })
            .await
            .unwrap();
        let s2 = storage
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Samoa West").unwrap(),
                location_label: None,
                coords: Coordinates::new(-14.0, -172.0).unwrap(),
                status: SpotStatus::WantToGo,
                summary: None,
            })
            .await
            .unwrap();
        let s3 = storage
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Pyrenees").unwrap(),
                location_label: None,
                coords: Coordinates::new(42.6, 0.1).unwrap(),
                status: SpotStatus::WantToGo,
                summary: None,
            })
            .await
            .unwrap();

        // Cursor pagination traverses all 3 spots without overlap or omission
        let p1 = storage
            .list_spots(ListSpotsFilter {
                limit: 2,
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(p1.items.len(), 2);
        let cursor = p1.next_cursor.as_deref().unwrap().parse().unwrap();
        let p2 = storage
            .list_spots(ListSpotsFilter {
                limit: 2,
                cursor: Some(cursor),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(p2.items.len(), 1);
        assert!(p2.next_cursor.is_none());

        // Wrapped antimeridian bbox includes 178° and -172° while excluding 0.1°
        let pacific = storage
            .list_spots(ListSpotsFilter {
                bbox: Some(BBox::parse("170,-25,195,-10").unwrap()),
                ..Default::default()
            })
            .await
            .unwrap();
        let pacific_ids: Vec<_> = pacific.items.iter().map(|s| s.id).collect();
        assert_eq!(pacific_ids.len(), 2);
        assert!(pacific_ids.contains(&s1.spot.id));
        assert!(pacific_ids.contains(&s2.spot.id));
        assert!(!pacific_ids.contains(&s3.spot.id));

        // Updating summary replaces FTS5 entry; deleting spot removes both spots_fts & visits_fts
        storage
            .update_spot(
                s1.spot.id,
                UpdateSpotInput {
                    summary: PatchField::Value("beta summary".into()),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        let old_term = storage
            .list_spots(ListSpotsFilter {
                query: Some("alpha".into()),
                ..Default::default()
            })
            .await
            .unwrap();
        assert!(old_term.items.is_empty());
        let new_term = storage
            .list_spots(ListSpotsFilter {
                query: Some("beta".into()),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(new_term.items.len(), 1);

        let v = storage
            .create_visit(
                s1.spot.id,
                CreateVisitInput {
                    visited_on: VisitDate::parse("2026-08-01").unwrap(),
                    rating: Some(Rating::new(5).unwrap()),
                    notes: "uniquevisitword".into(),
                },
            )
            .await
            .unwrap();
        storage.delete_visit(v.id).await.unwrap();
        let after_del_visit = storage
            .list_spots(ListSpotsFilter {
                query: Some("uniquevisitword".into()),
                ..Default::default()
            })
            .await
            .unwrap();
        assert!(after_del_visit.items.is_empty());

        // set_spot_lists returns list IDs sorted by list name_norm ASC
        let z_list = storage
            .create_list(ListName::parse("Zermatt").unwrap())
            .await
            .unwrap();
        let a_list = storage
            .create_list(ListName::parse("Alps").unwrap())
            .await
            .unwrap();
        let returned = storage
            .set_spot_lists(s3.spot.id, vec![z_list.id, a_list.id])
            .await
            .unwrap();
        assert_eq!(returned, vec![a_list.id, z_list.id]);

        // backup_file_read_only rejects missing source and self-overwrite
        let missing =
            std::env::temp_dir().join(format!("does-not-exist-{}.db", uuid::Uuid::now_v7()));
        let dest = std::env::temp_dir().join(format!("backup-dest-{}.db", uuid::Uuid::now_v7()));
        assert!(Storage::backup_file_read_only(&missing, &dest).is_err());

        let file_db = std::env::temp_dir().join(format!("live-src-{}.db", uuid::Uuid::now_v7()));
        let live = Storage::open_file(&file_db).unwrap();
        let _ = live
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Live Spot").unwrap(),
                location_label: None,
                coords: Coordinates::new(42.0, 1.0).unwrap(),
                status: SpotStatus::WantToGo,
                summary: None,
            })
            .await
            .unwrap();
        assert!(Storage::backup_file_read_only(&file_db, &file_db).is_err());
        Storage::backup_file_read_only(&file_db, &dest).unwrap();
        let reopened = Storage::open_file(&dest).unwrap();
        assert_eq!(
            reopened
                .list_spots(ListSpotsFilter::default())
                .await
                .unwrap()
                .items
                .len(),
            1
        );
        let _ = std::fs::remove_file(&file_db);
        let _ = std::fs::remove_file(&dest);
    }

    #[tokio::test]
    async fn fts_matches_location_label_and_link_title_patches_cleanly() {
        let storage = Storage::open_in_memory().unwrap();
        let eus = storage
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Eus").unwrap(),
                location_label: Some("Occitanie, France".into()),
                coords: Coordinates::new(42.6436, 2.4568).unwrap(),
                status: SpotStatus::WantToGo,
                summary: None,
            })
            .await
            .unwrap();

        let by_region = storage
            .list_spots(ListSpotsFilter {
                query: Some("Occitanie".into()),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(by_region.items.len(), 1);
        assert_eq!(by_region.items[0].id, eus.spot.id);
        assert_eq!(
            by_region.items[0].location_label.as_deref(),
            Some("Occitanie, France")
        );

        let link = storage
            .create_link(
                eus.spot.id,
                CreateLinkInput {
                    url: SpotUrl::parse("https://www.wikiloc.com/hiking-trails/eus-1").unwrap(),
                    title: Some("Canigou viewpoint".into()),
                    labels: vec!["route".into()],
                },
            )
            .await
            .unwrap();
        assert_eq!(link.title.as_deref(), Some("Canigou viewpoint"));

        let cleared = storage
            .update_link(
                link.id,
                domain::UpdateLinkInput {
                    title: PatchField::Null,
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(cleared.title, None);
    }

    #[tokio::test]
    async fn migration_003_upgrades_existing_v2_db_without_data_loss() {
        let tmp = std::env::temp_dir().join(format!("migrate-v2-{}.db", uuid::Uuid::now_v7()));
        {
            let conn = rusqlite::Connection::open(&tmp).unwrap();
            conn.execute_batch(
                "CREATE TABLE schema_migrations (
                    version INTEGER PRIMARY KEY,
                    name TEXT NOT NULL,
                    applied_at TEXT NOT NULL
                );",
            )
            .unwrap();
            conn.execute_batch(include_str!("../migrations/001_spots.sql"))
                .unwrap();
            conn.execute_batch(include_str!("../migrations/002_links_lists_visits_fts.sql"))
                .unwrap();
            conn.execute(
                "INSERT INTO schema_migrations (version, name, applied_at) VALUES (1, '001_spots', '2026-01-01T00:00:00Z'), (2, '002_links_lists_visits_fts', '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
            let id = domain::SpotId::new().to_string();
            conn.execute(
                "INSERT INTO spots (id, title, lat, lng, status, summary, created_at, updated_at)
                 VALUES (?1, 'Banyoles', 42.116, 2.766, 'done', 'Lago bonito', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                [&id],
            )
            .unwrap();
            let lid = domain::LinkId::new().to_string();
            conn.execute(
                "INSERT INTO spot_links (id, spot_id, url, labels, created_at, updated_at)
                 VALUES (?1, ?2, 'https://www.wikiloc.com/hiking-trails/banyoles-1', '[\"loop\"]', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                [&lid, &id],
            )
            .unwrap();
        }

        let upgraded = Storage::open_file(&tmp).unwrap();
        let found = upgraded
            .list_spots(ListSpotsFilter {
                query: Some("Banyoles".into()),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(found.items.len(), 1);
        assert_eq!(found.items[0].location_label, None);
        let detail = upgraded.get_spot(found.items[0].id).await.unwrap();
        assert_eq!(detail.links.len(), 1);
        assert_eq!(detail.links[0].title, None);

        let _ = std::fs::remove_file(&tmp);
    }
}
