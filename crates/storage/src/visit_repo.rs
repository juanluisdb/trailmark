use std::collections::HashMap;
use std::str::FromStr;

use rusqlite::{Connection, OptionalExtension, Row, TransactionBehavior};
use time::OffsetDateTime;

use domain::{
    CreateVisitInput, DomainError, PatchField, SpotId, TrackId, UpdateVisitInput, Visit, VisitId,
};

use crate::spot_repo::fetch_spot_by_id;
use crate::{Storage, StorageError, format_rfc3339, parse_rfc3339};

#[derive(Debug, Default, Clone)]
pub(crate) struct VisitAggregate {
    pub count: u32,
    pub last_visited_on: Option<String>,
    pub last_rating: Option<u8>,
}

fn ensure_track_belongs_to_spot(
    conn: &Connection,
    spot_id: SpotId,
    track_id: TrackId,
) -> Result<(), StorageError> {
    let owner: Option<String> = conn
        .query_row(
            "SELECT spot_id FROM spot_tracks WHERE id = ?1",
            [track_id.to_string()],
            |row| row.get(0),
        )
        .optional()?;
    match owner {
        Some(owner_id) if owner_id == spot_id.to_string() => Ok(()),
        _ => Err(DomainError::Validation(format!(
            "track {track_id} does not belong to spot {spot_id}"
        ))
        .into()),
    }
}

impl Storage {
    pub async fn create_visit(
        &self,
        spot_id: SpotId,
        input: CreateVisitInput,
    ) -> Result<Visit, StorageError> {
        self.run(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            if fetch_spot_by_id(&tx, spot_id)?.is_none() {
                return Err(DomainError::NotFound(format!("spot {spot_id}")).into());
            }
            if let Some(track_id) = input.track_id {
                ensure_track_belongs_to_spot(&tx, spot_id, track_id)?;
            }

            let id = VisitId::new();
            let now = format_rfc3339(OffsetDateTime::now_utc())?;
            let visited_on = input.visited_on.map(|d| d.format_iso());
            let track_id = input.track_id.map(|t| t.to_string());
            let rating = input.rating.map(|r| r.get());

            tx.execute(
                "INSERT INTO visits (id, spot_id, track_id, visited_on, rating, notes, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                rusqlite::params![
                    id.to_string(),
                    spot_id.to_string(),
                    track_id,
                    visited_on,
                    rating,
                    input.notes,
                    now,
                    now,
                ],
            )?;

            tx.execute(
                "INSERT INTO visits_fts (visit_id, spot_id, notes) VALUES (?1, ?2, ?3)",
                rusqlite::params![id.to_string(), spot_id.to_string(), input.notes],
            )?;

            let created = fetch_visit_by_id(&tx, id)?
                .ok_or_else(|| StorageError::Internal("inserted visit missing".into()))?;
            tx.commit()?;
            Ok(created)
        })
        .await
    }

    pub async fn update_visit(
        &self,
        id: VisitId,
        input: UpdateVisitInput,
    ) -> Result<Visit, StorageError> {
        self.run(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let current = fetch_visit_by_id(&tx, id)?
                .ok_or_else(|| DomainError::NotFound(format!("visit {id}")))?;

            let visited_on = match input.visited_on {
                PatchField::Missing => current.visited_on,
                PatchField::Null => None,
                PatchField::Value(d) => Some(d.format_iso()),
            };
            let track_id = match input.track_id {
                PatchField::Missing => current.track_id,
                PatchField::Null => None,
                PatchField::Value(tid) => {
                    ensure_track_belongs_to_spot(&tx, current.spot_id, tid)?;
                    Some(tid)
                }
            };
            let rating = match input.rating {
                PatchField::Missing => current.rating,
                PatchField::Null => None,
                PatchField::Value(r) => Some(r.get()),
            };
            let notes = input.notes.unwrap_or(current.notes);
            let now = format_rfc3339(OffsetDateTime::now_utc())?;

            tx.execute(
                "UPDATE visits SET visited_on = ?1, track_id = ?2, rating = ?3, notes = ?4, updated_at = ?5
                 WHERE id = ?6",
                rusqlite::params![
                    visited_on,
                    track_id.map(|t| t.to_string()),
                    rating,
                    notes,
                    now,
                    id.to_string(),
                ],
            )?;

            tx.execute(
                "DELETE FROM visits_fts WHERE visit_id = ?1",
                [id.to_string()],
            )?;
            tx.execute(
                "INSERT INTO visits_fts (visit_id, spot_id, notes) VALUES (?1, ?2, ?3)",
                rusqlite::params![id.to_string(), current.spot_id.to_string(), notes],
            )?;

            let updated = fetch_visit_by_id(&tx, id)?
                .ok_or_else(|| StorageError::Internal("updated visit missing".into()))?;
            tx.commit()?;
            Ok(updated)
        })
        .await
    }

    pub async fn delete_visit(&self, id: VisitId) -> Result<(), StorageError> {
        self.run(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let affected = tx.execute("DELETE FROM visits WHERE id = ?1", [id.to_string()])?;
            if affected == 0 {
                return Err(DomainError::NotFound(format!("visit {id}")).into());
            }
            tx.execute(
                "DELETE FROM visits_fts WHERE visit_id = ?1",
                [id.to_string()],
            )?;
            tx.commit()?;
            Ok(())
        })
        .await
    }
}

pub(crate) fn fetch_visits_for_spot(
    conn: &Connection,
    spot_id: SpotId,
) -> Result<Vec<Visit>, StorageError> {
    let mut stmt = conn.prepare(
        "SELECT id, spot_id, track_id, visited_on, rating, notes, created_at, updated_at
         FROM visits
         WHERE spot_id = ?1
         ORDER BY visited_on DESC NULLS LAST, created_at DESC, id DESC",
    )?;
    let rows = stmt.query_map([spot_id.to_string()], row_to_visit)?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(StorageError::from)
}

pub(crate) fn fetch_visit_aggregates_for_spots(
    conn: &Connection,
    spot_ids: &[SpotId],
) -> Result<HashMap<SpotId, VisitAggregate>, StorageError> {
    let mut map: HashMap<SpotId, VisitAggregate> = HashMap::new();
    if spot_ids.is_empty() {
        return Ok(map);
    }
    let placeholders = vec!["?"; spot_ids.len()].join(",");
    let sql = format!(
        "SELECT spot_id, visited_on, rating
         FROM visits
         WHERE spot_id IN ({placeholders})
         ORDER BY spot_id ASC, visited_on DESC NULLS LAST, created_at DESC, id DESC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let params: Vec<String> = spot_ids.iter().map(ToString::to_string).collect();
    let mut rows = stmt.query(rusqlite::params_from_iter(params.iter()))?;
    while let Some(row) = rows.next()? {
        let sid_str: String = row.get(0)?;
        let visited_on: Option<String> = row.get(1)?;
        let rating: Option<u8> = row.get(2)?;
        let sid = SpotId::from_str(&sid_str)
            .map_err(|e| StorageError::Internal(format!("corrupt spot_id: {e}")))?;
        let agg = map.entry(sid).or_default();
        agg.count += 1;
        if agg.last_visited_on.is_none() && visited_on.is_some() {
            agg.last_visited_on = visited_on;
        }
        if agg.last_rating.is_none() && rating.is_some() {
            agg.last_rating = rating;
        }
    }
    Ok(map)
}

fn fetch_visit_by_id(conn: &Connection, id: VisitId) -> Result<Option<Visit>, StorageError> {
    conn.query_row(
        "SELECT id, spot_id, track_id, visited_on, rating, notes, created_at, updated_at
         FROM visits WHERE id = ?1",
        [id.to_string()],
        row_to_visit,
    )
    .optional()
    .map_err(StorageError::from)
}

fn row_to_visit(row: &Row<'_>) -> Result<Visit, rusqlite::Error> {
    let id_str: String = row.get(0)?;
    let spot_id_str: String = row.get(1)?;
    let track_id_str: Option<String> = row.get(2)?;
    let created_str: String = row.get(6)?;
    let updated_str: String = row.get(7)?;

    let id = VisitId::from_str(&id_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let spot_id = SpotId::from_str(&spot_id_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(1, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let track_id = match track_id_str {
        Some(raw) => Some(TrackId::from_str(&raw).map_err(|e| {
            rusqlite::Error::FromSqlConversionFailure(2, rusqlite::types::Type::Text, Box::new(e))
        })?),
        None => None,
    };
    let created_at = parse_rfc3339(&created_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(6, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let updated_at = parse_rfc3339(&updated_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(7, rusqlite::types::Type::Text, Box::new(e))
    })?;

    Ok(Visit {
        id,
        spot_id,
        track_id,
        visited_on: row.get(3)?,
        rating: row.get(4)?,
        notes: row.get(5)?,
        created_at,
        updated_at,
    })
}
