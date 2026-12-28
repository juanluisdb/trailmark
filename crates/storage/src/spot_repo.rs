use std::collections::{BTreeSet, HashSet};
use std::str::FromStr;

use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension, Row, TransactionBehavior};
use sha2::{Digest, Sha256};
use time::OffsetDateTime;
use uuid::Uuid;

use domain::{
    CreateSpotInput, DomainError, ListSpotsFilter, LngFilter, Paginated, PatchField, Spot,
    SpotDetail, SpotId, SpotSummary, UpdateSpotInput, build_fts_query,
};

use crate::link_repo::{fetch_links_for_spot, insert_link_in_tx};
use crate::list_repo::{fetch_list_by_id, fetch_list_ids_for_spot, fetch_list_ids_for_spots};
use crate::track_repo::{fetch_track_summaries_for_spots, fetch_tracks_for_spot};
use crate::visit_repo::{fetch_visit_aggregates_for_spots, fetch_visits_for_spot};
use crate::{Storage, StorageError, format_rfc3339, parse_rfc3339};

#[derive(Debug)]
pub enum SpotCreation {
    Created(SpotDetail),
    Replayed(SpotDetail),
}

fn insert_spot(
    tx: &rusqlite::Transaction<'_>,
    input: CreateSpotInput,
) -> Result<SpotDetail, StorageError> {
    let mut deduped_lists = Vec::new();
    let mut seen_lists = HashSet::new();
    for list_id in input.list_ids {
        if seen_lists.insert(list_id) {
            if fetch_list_by_id(tx, list_id)?.is_none() {
                return Err(DomainError::NotFound(format!("list {list_id}")).into());
            }
            deduped_lists.push(list_id);
        }
    }

    let id = SpotId::new();
    let now = OffsetDateTime::now_utc();
    let now_str = format_rfc3339(now)?;
    tx.execute(
        "INSERT INTO spots (id, title, location_label, lat, lng, summary, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        rusqlite::params![
            id.to_string(),
            input.title.as_str(),
            input.location_label.as_deref(),
            input.coords.lat,
            input.coords.lng,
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
    for list_id in deduped_lists {
        tx.execute(
            "INSERT INTO spot_lists (spot_id, list_id) VALUES (?1, ?2)",
            rusqlite::params![id.to_string(), list_id.to_string()],
        )?;
    }
    for link in input.links {
        insert_link_in_tx(tx, id, link, &now_str)?;
    }
    let detail = fetch_spot_detail(tx, id)?
        .ok_or_else(|| StorageError::Internal("inserted spot missing".into()))?;
    Ok(detail)
}

// A stable field order binds a key to the original, normalized request even after edits.
fn creation_fingerprint(input: &CreateSpotInput) -> Result<[u8; 32], StorageError> {
    // SQLite round-trips both signs of zero as 0.0.
    let coordinate = |n: f64| if n == 0.0 { 0.0 } else { n };
    let list_ids: Vec<String> = input
        .list_ids
        .iter()
        .map(ToString::to_string)
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    let links: Vec<(&str, Option<&str>, &[String])> = input
        .links
        .iter()
        .map(|l| (l.url.as_str(), l.title.as_deref(), l.labels.as_slice()))
        .collect();
    // Preserve the legacy 5-tuple hash when no lists or links are attached so
    // pre-upgrade spot_creations rows still replay cleanly across deploy.
    let payload = if list_ids.is_empty() && links.is_empty() {
        serde_json::to_vec(&(
            input.title.as_str(),
            &input.location_label,
            coordinate(input.coords.lat),
            coordinate(input.coords.lng),
            &input.summary,
        ))
    } else {
        serde_json::to_vec(&(
            input.title.as_str(),
            &input.location_label,
            coordinate(input.coords.lat),
            coordinate(input.coords.lng),
            &input.summary,
            &list_ids,
            &links,
        ))
    }
    .map_err(|e| StorageError::Internal(format!("serialize creation request: {e}")))?;
    Ok(Sha256::digest(payload).into())
}

impl Storage {
    pub async fn create_spot(&self, input: CreateSpotInput) -> Result<SpotDetail, StorageError> {
        self.run(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let detail = insert_spot(&tx, input)?;
            tx.commit()?;
            Ok(detail)
        })
        .await
    }

    pub async fn create_spot_once(
        &self,
        request_id: Uuid,
        input: CreateSpotInput,
    ) -> Result<SpotCreation, StorageError> {
        let fingerprint = creation_fingerprint(&input)?;
        self.run(move |conn| {
            let key = request_id.to_string();
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let previous = tx
                .query_row(
                    "SELECT fingerprint, spot_id FROM spot_creations WHERE request_id = ?1",
                    [&key],
                    |row| Ok((row.get::<_, Vec<u8>>(0)?, row.get::<_, Option<String>>(1)?)),
                )
                .optional()?;
            if let Some((original, stored_id)) = previous {
                let stored_id = stored_id
                    .ok_or_else(|| DomainError::Conflict("the saved spot was deleted".into()))?;
                if original != fingerprint {
                    return Err(DomainError::Conflict(
                        "request ID already used for a different spot payload".into(),
                    )
                    .into());
                }
                let detail = fetch_spot_detail(&tx, SpotId::from_str(&stored_id)?)?
                    .ok_or_else(|| StorageError::Internal("missing spot for creation".into()))?;
                return Ok(SpotCreation::Replayed(detail));
            }

            let detail = insert_spot(&tx, input)?;
            tx.execute(
                "INSERT INTO spot_creations (request_id, fingerprint, spot_id) VALUES (?1, ?2, ?3)",
                rusqlite::params![key, fingerprint.as_slice(), detail.spot.id.to_string()],
            )?;
            tx.commit()?;
            Ok(SpotCreation::Created(detail))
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

            if let Some(visited) = filter.visited {
                if visited {
                    clauses.push("EXISTS (SELECT 1 FROM visits v WHERE v.spot_id = s.id)".into());
                } else {
                    clauses
                        .push("NOT EXISTS (SELECT 1 FROM visits v WHERE v.spot_id = s.id)".into());
                }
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
                "SELECT s.id, s.title, s.location_label, s.lat, s.lng, s.summary, s.created_at, s.updated_at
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
            let mut visit_map = fetch_visit_aggregates_for_spots(conn, &spot_ids)?;
            let mut track_map = fetch_track_summaries_for_spots(conn, &spot_ids)?;

            let items = spots
                .into_iter()
                .map(|spot| {
                    let list_ids = list_map.remove(&spot.id).unwrap_or_default();
                    let agg = visit_map.remove(&spot.id).unwrap_or_default();
                    let track_agg = track_map.remove(&spot.id).unwrap_or_default();
                    SpotSummary {
                        id: spot.id,
                        title: spot.title,
                        location_label: spot.location_label,
                        lat: spot.lat,
                        lng: spot.lng,
                        summary: spot.summary,
                        list_ids,
                        visit_count: agg.count,
                        last_visited_on: agg.last_visited_on,
                        last_rating: agg.last_rating,
                        track_count: track_agg.count,
                        primary_distance_m: track_agg.primary_distance_m,
                        primary_elevation_gain_m: track_agg.primary_elevation_gain_m,
                        primary_is_loop: track_agg.primary_is_loop,
                        primary_preview_coords: track_agg.primary_preview_coords,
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
            let summary = match input.summary {
                PatchField::Missing => current.summary.clone(),
                PatchField::Null => None,
                PatchField::Value(v) => Some(v),
            };
            let now_str = format_rfc3339(OffsetDateTime::now_utc())?;

            tx.execute(
                "UPDATE spots
                 SET title = ?1, location_label = ?2, lat = ?3, lng = ?4, summary = ?5, updated_at = ?6
                 WHERE id = ?7",
                rusqlite::params![
                    title,
                    location_label.as_deref(),
                    lat,
                    lng,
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
        "SELECT id, title, location_label, lat, lng, summary, created_at, updated_at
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
    let tracks = fetch_tracks_for_spot(conn, id)?;
    Ok(Some(SpotDetail {
        spot,
        list_ids,
        links,
        visits,
        tracks,
    }))
}

fn row_to_spot(row: &Row<'_>) -> Result<Spot, rusqlite::Error> {
    let id_str: String = row.get(0)?;
    let created_str: String = row.get(6)?;
    let updated_str: String = row.get(7)?;

    let id = SpotId::from_str(&id_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let created_at = parse_rfc3339(&created_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(6, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let updated_at = parse_rfc3339(&updated_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(7, rusqlite::types::Type::Text, Box::new(e))
    })?;

    Ok(Spot {
        id,
        title: row.get(1)?,
        location_label: row.get(2)?,
        lat: row.get(3)?,
        lng: row.get(4)?,
        summary: row.get(5)?,
        created_at,
        updated_at,
    })
}

#[cfg(test)]
mod tests {
    use domain::{
        BBox, Coordinates, CreateLinkInput, CreateSpotInput, CreateVisitInput, DomainError,
        LinkKind, ListName, ListSpotsFilter, PatchField, Rating, SpotTitle, SpotUrl,
        UpdateSpotInput, UpdateVisitInput, VisitDate, normalize_labels, parse_gpx,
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
                summary: Some("autumn beech forest".into()),
                list_ids: vec![],
                links: vec![],
            })
            .await
            .unwrap();

        let _alps = storage
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Lago di Sorapis").unwrap(),
                location_label: Some("Veneto, Italy".into()),
                coords: Coordinates::new(46.512, 12.222).unwrap(),
                summary: None,
                list_ids: vec![],
                links: vec![],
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
                summary: Some("classic scramble".into()),
                list_ids: vec![],
                links: vec![],
            })
            .await
            .unwrap();

        let kept = storage
            .update_spot(
                created.spot.id,
                UpdateSpotInput {
                    title: Some(SpotTitle::parse("Pedraforca Pollegó").unwrap()),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(kept.spot.summary.as_deref(), Some("classic scramble"));
        assert_eq!(kept.spot.title, "Pedraforca Pollegó");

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
                summary: None,
                list_ids: vec![],
                links: vec![],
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
                summary: None,
                list_ids: vec![],
                links: vec![],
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
    async fn visits_support_optional_dates_track_linking_and_track_delete_preserves_visit() {
        let storage = Storage::open_in_memory().unwrap();
        let spot = save_fixture(&storage, "Pedraforca", 42.24, 1.70, None).await;
        let other = save_fixture(&storage, "Banyoles", 42.12, 2.75, None).await;

        let gpx = r#"<gpx version="1.1"><trk><name>Enforcadura</name><trkseg>
            <trkpt lat="42.2400" lon="1.7030"><ele>1650</ele></trkpt>
            <trkpt lat="42.2450" lon="1.7060"><ele>2150</ele></trkpt>
        </trkseg></trk></gpx>"#;
        let track = storage
            .create_track(
                spot,
                parse_gpx(gpx.as_bytes(), None, Some("p.gpx")).unwrap(),
            )
            .await
            .unwrap();

        // Cross-spot track_id is rejected.
        let bad = storage
            .create_visit(
                other,
                CreateVisitInput {
                    visited_on: None,
                    track_id: Some(track.id),
                    rating: None,
                    notes: String::new(),
                },
            )
            .await;
        assert!(matches!(
            bad,
            Err(StorageError::Domain(DomainError::Validation(_)))
        ));

        // Dateless quick visit ("Been here") and route-linked visit both succeed.
        let quick = storage
            .create_visit(
                spot,
                CreateVisitInput {
                    visited_on: None,
                    track_id: None,
                    rating: None,
                    notes: String::new(),
                },
            )
            .await
            .unwrap();
        assert_eq!(quick.visited_on, None);
        assert_eq!(quick.track_id, None);

        let route_visit = storage
            .create_visit(
                spot,
                CreateVisitInput {
                    visited_on: Some(VisitDate::parse("2026-06-14").unwrap()),
                    track_id: Some(track.id),
                    rating: Some(Rating::new(5).unwrap()),
                    notes: "Great ridge".into(),
                },
            )
            .await
            .unwrap();
        assert_eq!(route_visit.track_id, Some(track.id));

        // Deleting the GPX track preserves the visit with track_id cleared.
        storage.delete_track(track.id).await.unwrap();
        let detail = storage.get_spot(spot).await.unwrap();
        assert_eq!(detail.visits.len(), 2);
        assert_eq!(detail.visits[0].id, route_visit.id);
        assert_eq!(detail.visits[0].track_id, None);
        assert_eq!(detail.visits[0].notes, "Great ridge");
    }

    #[tokio::test]
    async fn visits_are_newest_first_and_last_rating_ignores_a_newer_unrated_visit() {
        let storage = Storage::open_in_memory().unwrap();
        let active = storage
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Peña Telera GR-11").unwrap(),
                location_label: Some("Huesca, Spain".into()),
                coords: Coordinates::new(42.66, -0.35).unwrap(),
                summary: Some("Aragón classic".into()),
                list_ids: vec![],
                links: vec![],
            })
            .await
            .unwrap();

        let v1 = storage
            .create_visit(
                active.spot.id,
                CreateVisitInput {
                    visited_on: Some(VisitDate::parse("2026-09-10").unwrap()),
                    track_id: None,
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
                    visited_on: Some(VisitDate::parse("2026-10-12").unwrap()),
                    track_id: None,
                    rating: None,
                    notes: "Snowy ridge return".into(),
                },
            )
            .await
            .unwrap();

        let after = storage.get_spot(active.spot.id).await.unwrap();
        let visit_ids: Vec<_> = after.visits.iter().map(|visit| visit.id).collect();
        assert_eq!(visit_ids, [v2.id, v1.id]);

        let page = storage
            .list_spots(ListSpotsFilter::default())
            .await
            .unwrap();
        assert_eq!(page.items[0].id, active.spot.id);
        assert_eq!(page.items[0].visit_count, 2);
        assert_eq!(page.items[0].last_visited_on.as_deref(), Some("2026-10-12"));
        assert_eq!(page.items[0].last_rating, Some(4));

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
            .list_spots(ListSpotsFilter::default())
            .await
            .unwrap();
        assert_eq!(refreshed.items[0].id, active.spot.id);
        assert_eq!(refreshed.items[0].last_rating, None);
    }

    #[tokio::test]
    async fn fts_matches_diacritics_and_hyphens_in_spot_fields_and_visit_notes() {
        let storage = Storage::open_in_memory().unwrap();
        let active = storage
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Peña Telera GR-11").unwrap(),
                location_label: Some("Huesca, Spain".into()),
                coords: Coordinates::new(42.66, -0.35).unwrap(),
                summary: Some("Aragón classic".into()),
                list_ids: vec![],
                links: vec![],
            })
            .await
            .unwrap();

        storage
            .create_visit(
                active.spot.id,
                CreateVisitInput {
                    visited_on: Some(VisitDate::parse("2026-09-10").unwrap()),
                    track_id: None,
                    rating: Some(Rating::new(4).unwrap()),
                    notes: "Loved the turquoise ibón at sunrise".into(),
                },
            )
            .await
            .unwrap();

        let by_visit_note = storage
            .list_spots(ListSpotsFilter {
                query: Some("ibon".into()),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(by_visit_note.items.len(), 1);
        assert_eq!(by_visit_note.items[0].id, active.spot.id);

        let by_hyphen_and_accent = storage
            .list_spots(ListSpotsFilter {
                query: Some("Pena GR-11 Aragon".into()),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(by_hyphen_and_accent.items.len(), 1);
        assert_eq!(by_hyphen_and_accent.items[0].id, active.spot.id);
    }

    #[tokio::test]
    async fn online_backup_preserves_spots_and_fts_cleanly() {
        let storage = Storage::open_in_memory().unwrap();
        let created = storage
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Aneto").unwrap(),
                location_label: None,
                coords: Coordinates::new(42.631, 0.656).unwrap(),
                summary: Some("glacier summit".into()),
                list_ids: vec![],
                links: vec![],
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

    async fn save_fixture(
        storage: &Storage,
        title: &str,
        lat: f64,
        lng: f64,
        summary: Option<&str>,
    ) -> domain::SpotId {
        storage
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse(title).unwrap(),
                location_label: None,
                coords: Coordinates::new(lat, lng).unwrap(),
                summary: summary.map(str::to_owned),
                list_ids: vec![],
                links: vec![],
            })
            .await
            .unwrap()
            .spot
            .id
    }

    #[tokio::test]
    async fn visited_filter_returns_only_matching_spots() {
        let db = Storage::open_in_memory().unwrap();
        let visited_spot = save_fixture(&db, "Summit", 42.0, 2.0, None).await;
        let unvisited_spot = save_fixture(&db, "Lake", 42.0, 2.0, None).await;
        db.create_visit(
            visited_spot,
            CreateVisitInput {
                visited_on: None,
                track_id: None,
                rating: None,
                notes: String::new(),
            },
        )
        .await
        .unwrap();

        let visited_page = db
            .list_spots(ListSpotsFilter {
                visited: Some(true),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(
            visited_page.items.iter().map(|s| s.id).collect::<Vec<_>>(),
            [visited_spot]
        );

        let unvisited_page = db
            .list_spots(ListSpotsFilter {
                visited: Some(false),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(
            unvisited_page
                .items
                .iter()
                .map(|s| s.id)
                .collect::<Vec<_>>(),
            [unvisited_spot]
        );
    }

    #[tokio::test]
    async fn deleting_a_spot_removes_its_search_rows_and_preserves_others() {
        let db = Storage::open_in_memory().unwrap();
        let gone = save_fixture(&db, "Lake", 42.0, 2.0, None).await;
        let kept = save_fixture(&db, "Pass", 42.0, 2.0, None).await;
        for id in [gone, kept] {
            db.create_visit(
                id,
                CreateVisitInput {
                    visited_on: Some(VisitDate::parse("2026-03-01").unwrap()),
                    track_id: None,
                    rating: None,
                    notes: "orchids".into(),
                },
            )
            .await
            .unwrap();
        }
        db.delete_spot(gone).await.unwrap();
        for (id, expected) in [(gone, (0, 0)), (kept, (1, 1))] {
            let counts: (i64, i64) = db
                .run(move |conn| {
                    conn.query_row(
                        "SELECT (SELECT COUNT(*) FROM spots_fts WHERE spot_id = ?1),
                                (SELECT COUNT(*) FROM visits_fts WHERE spot_id = ?1)",
                        [id.to_string()],
                        |row| Ok((row.get(0)?, row.get(1)?)),
                    )
                    .map_err(StorageError::from)
                })
                .await
                .unwrap();
            assert_eq!(counts, expected, "index rows for {id}");
        }
    }

    #[tokio::test]
    async fn cursor_pagination_preserves_descending_id_order_across_pages() {
        let storage = Storage::open_in_memory().unwrap();
        let s1 = save_fixture(&storage, "Fiji East", -18.0, 178.0, None).await;
        let s2 = save_fixture(&storage, "Samoa West", -14.0, -172.0, None).await;
        let s3 = save_fixture(&storage, "Pyrenees", 42.6, 0.1, None).await;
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

        let mut expected = [s1, s2, s3];
        expected.sort_unstable_by(|a, b| b.cmp(a));
        let actual: Vec<_> = p1
            .items
            .iter()
            .chain(&p2.items)
            .map(|spot| spot.id)
            .collect();
        assert_eq!(actual, expected);
    }

    proptest::proptest! {
        #![proptest_config(proptest::test_runner::Config::with_cases(48))]

        #[test]
        fn sqlite_pages_match_filtered_and_sorted_reference(
            points in proptest::collection::vec((-90_i32..=90, -180_i32..=180, proptest::bool::ANY), 0..15),
            visited in proptest::option::of(proptest::bool::ANY),
            min_lat in -75_i32..=-5,
            max_lat in 5_i32..=75,
            west in 90_i32..=170,
            width in 100_i32..=190,
            page_size in 2_u32..=10,
        ) {
            use proptest::prelude::*;

            let rt = tokio::runtime::Builder::new_current_thread().build().unwrap();
            rt.block_on(async {
                let storage = Storage::open_in_memory().unwrap();
                let mut fixtures = Vec::new();
                // Include both longitude ranges and latitude boundaries in every run.
                let anchor_visited = visited.unwrap_or(true);
                let anchors = [
                    (min_lat, west, anchor_visited),
                    (max_lat, west + width - 360, anchor_visited),
                    (0, west + 1, anchor_visited),
                    (0, west, false),
                    (0, west, true),
                    (min_lat - 1, west, anchor_visited),
                ];
                for (i, (lat, lng, is_visited)) in points.into_iter().chain(anchors).enumerate() {
                    let id = save_fixture(
                        &storage, &format!("Peak {i}"), f64::from(lat), f64::from(lng), None,
                    ).await;
                    if is_visited {
                        storage.create_visit(id, CreateVisitInput {
                            visited_on: None,
                            track_id: None,
                            rating: None,
                            notes: String::new(),
                        }).await.unwrap();
                    }
                    fixtures.push((id, lat, lng, is_visited));
                }

                for (west, width) in [(west, width), (-100, width)] {
                    let bbox = BBox::parse(&format!("{west},{min_lat},{},{max_lat}", west + width)).unwrap();
                    let mut expected: Vec<_> = fixtures.iter().filter_map(|&(id, lat, lng, is_visited)| {
                        let offset = (lng - west).rem_euclid(360);
                        ((min_lat..=max_lat).contains(&lat) && offset <= width
                            && visited.is_none_or(|required| is_visited == required)).then_some(id)
                    }).collect();
                    expected.sort_unstable_by(|a, b| b.cmp(a));

                    for limit in [1, page_size] {
                        let mut cursor = None;
                        let mut actual = Vec::new();
                        for _ in 0..=expected.len() {
                            let page = storage.list_spots(ListSpotsFilter {
                                bbox: Some(bbox), visited, limit, cursor, ..Default::default()
                            }).await.unwrap();
                            prop_assert!(page.items.len() <= limit as usize);
                            actual.extend(page.items.iter().map(|spot| spot.id));
                            match page.next_cursor {
                                Some(next) => cursor = Some(next.parse().unwrap()),
                                None => {
                                    cursor = None;
                                    break;
                                }
                            }
                        }
                        prop_assert!(cursor.is_none(), "pagination did not terminate for {:?}", bbox);
                        prop_assert_eq!(&actual, &expected, "bbox {:?}, visited {:?}, page size {}", bbox, visited, limit);
                    }
                }
                Ok(())
            })?;
        }
    }

    #[tokio::test]
    async fn wrapped_bbox_includes_both_sides_of_the_antimeridian() {
        let storage = Storage::open_in_memory().unwrap();
        let s1 = save_fixture(&storage, "Fiji East", -18.0, 178.0, None).await;
        let s2 = save_fixture(&storage, "Samoa West", -14.0, -172.0, None).await;
        let s3 = save_fixture(&storage, "Central", -14.0, 0.1, None).await;
        let pacific = storage
            .list_spots(ListSpotsFilter {
                bbox: Some(BBox::parse("170,-25,195,-10").unwrap()),
                ..Default::default()
            })
            .await
            .unwrap();
        let pacific_ids: Vec<_> = pacific.items.iter().map(|s| s.id).collect();
        assert_eq!(pacific_ids.len(), 2);
        assert!(pacific_ids.contains(&s1));
        assert!(pacific_ids.contains(&s2));
        assert!(!pacific_ids.contains(&s3));
    }

    #[tokio::test]
    async fn summary_update_replaces_indexed_terms() {
        let storage = Storage::open_in_memory().unwrap();
        let s1 = save_fixture(&storage, "Fiji East", -18.0, 178.0, Some("alpha summary")).await;
        storage
            .update_spot(
                s1,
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
        assert_eq!(
            new_term
                .items
                .iter()
                .map(|spot| spot.id)
                .collect::<Vec<_>>(),
            [s1]
        );
    }

    #[tokio::test]
    async fn deleting_a_visit_removes_its_search_term() {
        let storage = Storage::open_in_memory().unwrap();
        let s1 = save_fixture(&storage, "Fiji East", -18.0, 178.0, None).await;
        let v = storage
            .create_visit(
                s1,
                CreateVisitInput {
                    visited_on: Some(VisitDate::parse("2026-08-01").unwrap()),
                    track_id: None,
                    rating: Some(Rating::new(5).unwrap()),
                    notes: "uniquevisitword".into(),
                },
            )
            .await
            .unwrap();
        let indexed = storage
            .list_spots(ListSpotsFilter {
                query: Some("uniquevisitword".into()),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(
            indexed.items.iter().map(|spot| spot.id).collect::<Vec<_>>(),
            [s1]
        );
        storage.delete_visit(v.id).await.unwrap();
        let after_del_visit = storage
            .list_spots(ListSpotsFilter {
                query: Some("uniquevisitword".into()),
                ..Default::default()
            })
            .await
            .unwrap();
        assert!(after_del_visit.items.is_empty());
    }

    #[tokio::test]
    async fn set_spot_lists_returns_ids_in_normalized_name_order() {
        let storage = Storage::open_in_memory().unwrap();
        let s3 = save_fixture(&storage, "Pyrenees", 42.6, 0.1, None).await;
        let z_list = storage
            .create_list(ListName::parse("Zermatt").unwrap())
            .await
            .unwrap();
        let a_list = storage
            .create_list(ListName::parse("Alps").unwrap())
            .await
            .unwrap();
        let returned = storage
            .set_spot_lists(s3, vec![z_list.id, a_list.id])
            .await
            .unwrap();
        assert_eq!(returned, vec![a_list.id, z_list.id]);
    }

    #[tokio::test]
    async fn read_only_backup_rejects_missing_source() {
        let missing =
            std::env::temp_dir().join(format!("does-not-exist-{}.db", uuid::Uuid::now_v7()));
        let dest = std::env::temp_dir().join(format!("backup-dest-{}.db", uuid::Uuid::now_v7()));
        assert!(Storage::backup_file_read_only(&missing, &dest).is_err());
    }

    #[tokio::test]
    async fn read_only_backup_rejects_source_overwrite_and_copies_to_another_file() {
        let dest = std::env::temp_dir().join(format!("backup-dest-{}.db", uuid::Uuid::now_v7()));
        let file_db = std::env::temp_dir().join(format!("live-src-{}.db", uuid::Uuid::now_v7()));
        let live = Storage::open_file(&file_db).unwrap();
        let _ = live
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Live Spot").unwrap(),
                location_label: None,
                coords: Coordinates::new(42.0, 1.0).unwrap(),
                summary: None,
                list_ids: vec![],
                links: vec![],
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
                summary: None,
                list_ids: vec![],
                links: vec![],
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

    #[tokio::test]
    async fn legacy_five_tuple_fingerprint_replays_empty_composite_and_conflicts_on_lists() {
        let storage = Storage::open_in_memory().unwrap();
        let list = storage
            .create_list(domain::ListName::parse("Pyrenees").unwrap())
            .await
            .unwrap();
        let base_input = CreateSpotInput {
            title: SpotTitle::parse("Legacy Peak").unwrap(),
            location_label: Some("Huesca".into()),
            coords: Coordinates::new(42.65, -0.05).unwrap(),
            summary: Some("Rock face".into()),
            list_ids: vec![],
            links: vec![],
        };
        use sha2::{Digest, Sha256};

        let created = storage.create_spot(base_input.clone()).await.unwrap();
        let req_id = uuid::Uuid::now_v7();
        let legacy_payload = serde_json::to_vec(&(
            "Legacy Peak",
            &Some("Huesca"),
            42.65_f64,
            -0.05_f64,
            &Some("Rock face"),
        ))
        .unwrap();
        let legacy_hash: [u8; 32] = Sha256::digest(legacy_payload).into();
        let spot_id_str = created.spot.id.to_string();
        let key_str = req_id.to_string();
        storage
            .run(move |conn| {
                conn.execute(
                    "INSERT INTO spot_creations (request_id, fingerprint, spot_id) VALUES (?1, ?2, ?3)",
                    rusqlite::params![key_str, legacy_hash.as_slice(), spot_id_str],
                )?;
                Ok(())
            })
            .await
            .unwrap();

        match storage
            .create_spot_once(req_id, base_input.clone())
            .await
            .unwrap()
        {
            super::SpotCreation::Replayed(detail) => assert_eq!(detail.spot.id, created.spot.id),
            super::SpotCreation::Created(_) => panic!("expected replay of legacy 5-tuple row"),
        }

        let mut with_list = base_input;
        with_list.list_ids = vec![list.id];
        let err = storage
            .create_spot_once(req_id, with_list)
            .await
            .unwrap_err();
        assert!(matches!(
            err,
            StorageError::Domain(DomainError::Conflict(_))
        ));
    }
}
