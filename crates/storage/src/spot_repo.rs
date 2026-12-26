use std::str::FromStr;

use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension, Row, TransactionBehavior};
use time::OffsetDateTime;

use domain::{
    CreateSpotInput, DomainError, ListSpotsFilter, LngFilter, Paginated, PatchField, Spot,
    SpotDetail, SpotId, SpotStatus, SpotSummary, UpdateSpotInput,
};

use crate::{Storage, StorageError, format_rfc3339, parse_rfc3339};

impl Storage {
    pub async fn create_spot(&self, input: CreateSpotInput) -> Result<SpotDetail, StorageError> {
        self.run(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let id = SpotId::new();
            let now = OffsetDateTime::now_utc();
            let now_str = format_rfc3339(now)?;
            tx.execute(
                "INSERT INTO spots (id, title, lat, lng, status, summary, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                rusqlite::params![
                    id.to_string(),
                    input.title.as_str(),
                    input.coords.lat,
                    input.coords.lng,
                    input.status.as_str(),
                    input.summary.as_deref(),
                    now_str,
                    now_str,
                ],
            )?;
            let spot = fetch_spot_by_id(&tx, id)?
                .ok_or_else(|| StorageError::Internal("inserted spot missing".into()))?;
            tx.commit()?;
            Ok(SpotDetail {
                spot,
                list_ids: vec![],
            })
        })
        .await
    }

    pub async fn get_spot(&self, id: SpotId) -> Result<SpotDetail, StorageError> {
        self.run(move |conn| {
            let spot = fetch_spot_by_id(conn, id)?
                .ok_or_else(|| DomainError::NotFound(format!("spot {id}")))?;
            Ok(SpotDetail {
                spot,
                list_ids: vec![],
            })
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
                "SELECT s.id, s.title, s.lat, s.lng, s.status, s.summary, s.created_at, s.updated_at
                 FROM spots s
                 {where_sql}
                 ORDER BY s.id DESC
                 LIMIT ?"
            );

            let mut stmt = conn.prepare(&sql)?;
            let mut rows = stmt.query(rusqlite::params_from_iter(params.iter()))?;
            let mut items = Vec::new();
            while let Some(row) = rows.next()? {
                let spot = row_to_spot(row)?;
                items.push(SpotSummary {
                    id: spot.id,
                    title: spot.title,
                    lat: spot.lat,
                    lng: spot.lng,
                    status: spot.status,
                    summary: spot.summary,
                    list_ids: vec![],
                    visit_count: 0,
                    last_rating: None,
                    created_at: spot.created_at,
                    updated_at: spot.updated_at,
                });
            }

            let next_cursor = if items.len() > limit as usize {
                items.truncate(limit as usize);
                items.last().map(|s| s.id.to_string())
            } else {
                None
            };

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
                 SET title = ?1, lat = ?2, lng = ?3, status = ?4, summary = ?5, updated_at = ?6
                 WHERE id = ?7",
                rusqlite::params![
                    title,
                    lat,
                    lng,
                    status.as_str(),
                    summary.as_deref(),
                    now_str,
                    id.to_string(),
                ],
            )?;
            let updated = fetch_spot_by_id(&tx, id)?
                .ok_or_else(|| StorageError::Internal("updated spot missing".into()))?;
            tx.commit()?;
            Ok(SpotDetail {
                spot: updated,
                list_ids: vec![],
            })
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
            tx.commit()?;
            Ok(())
        })
        .await
    }
}

pub(crate) fn fetch_spot_by_id(conn: &Connection, id: SpotId) -> Result<Option<Spot>, StorageError> {
    conn.query_row(
        "SELECT id, title, lat, lng, status, summary, created_at, updated_at
         FROM spots WHERE id = ?1",
        [id.to_string()],
        row_to_spot,
    )
    .optional()
    .map_err(StorageError::from)
}

fn row_to_spot(row: &Row<'_>) -> Result<Spot, rusqlite::Error> {
    let id_str: String = row.get(0)?;
    let status_str: String = row.get(4)?;
    let created_str: String = row.get(6)?;
    let updated_str: String = row.get(7)?;

    let id = SpotId::from_str(&id_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let status = SpotStatus::parse(&status_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(4, rusqlite::types::Type::Text, Box::new(e))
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
        lat: row.get(2)?,
        lng: row.get(3)?,
        status,
        summary: row.get(5)?,
        created_at,
        updated_at,
    })
}

#[cfg(test)]
mod tests {
    use domain::{
        BBox, Coordinates, CreateSpotInput, ListSpotsFilter, PatchField, SpotStatus, SpotTitle,
        UpdateSpotInput,
    };

    use crate::Storage;

    #[tokio::test]
    async fn bbox_returns_only_spots_inside_viewport_and_updates_on_move() {
        let storage = Storage::open_in_memory().unwrap();

        let pyrenees = storage
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Ordesa Valley").unwrap(),
                coords: Coordinates::new(42.651, -0.055).unwrap(),
                status: SpotStatus::WantToGo,
                summary: Some("autumn beech forest".into()),
            })
            .await
            .unwrap();

        let _alps = storage
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Lago di Sorapis").unwrap(),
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

        // Move Pyrenees spot outside bbox and verify query reflects it immediately.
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
    async fn online_backup_preserves_spots_cleanly() {
        let storage = Storage::open_in_memory().unwrap();
        let created = storage
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Aneto").unwrap(),
                coords: Coordinates::new(42.631, 0.656).unwrap(),
                status: SpotStatus::WantToGo,
                summary: None,
            })
            .await
            .unwrap();

        let tmp = std::env::temp_dir().join(format!("hiking-backup-{}.db", uuid::Uuid::now_v7()));
        storage.backup_to(tmp.clone()).await.unwrap();

        let restored = Storage::open_file(&tmp).unwrap();
        let fetched = restored.get_spot(created.spot.id).await.unwrap();
        assert_eq!(fetched.spot.title, "Aneto");

        let _ = std::fs::remove_file(&tmp);
    }
}
