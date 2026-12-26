use std::collections::HashMap;
use std::str::FromStr;

use rusqlite::{Connection, OptionalExtension, Row, TransactionBehavior};
use time::OffsetDateTime;

use domain::{
    CreateVisitInput, DomainError, PatchField, SpotId, SpotStatus, UpdateVisitInput, Visit, VisitId,
};

use crate::spot_repo::fetch_spot_by_id;
use crate::{Storage, StorageError, format_rfc3339, parse_rfc3339};

#[derive(Debug, Default, Clone, Copy)]
pub(crate) struct VisitAggregate {
    pub count: u32,
    /// Rating of the latest visit ordered by `(visited_on DESC, created_at DESC)` that has a non-null rating.
    pub last_rating: Option<u8>,
}

impl Storage {
    pub async fn create_visit(
        &self,
        spot_id: SpotId,
        input: CreateVisitInput,
    ) -> Result<Visit, StorageError> {
        self.run(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let spot = fetch_spot_by_id(&tx, spot_id)?
                .ok_or_else(|| DomainError::NotFound(format!("spot {spot_id}")))?;

            let id = VisitId::new();
            let now = format_rfc3339(OffsetDateTime::now_utc())?;
            let visited_on = input.visited_on.format_iso();
            let rating = input.rating.map(|r| r.get());

            tx.execute(
                "INSERT INTO visits (id, spot_id, visited_on, rating, notes, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                rusqlite::params![
                    id.to_string(),
                    spot_id.to_string(),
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

            // Auto-promote want_to_go -> done transactionally; never unarchive archived spots.
            if spot.status == SpotStatus::WantToGo {
                tx.execute(
                    "UPDATE spots SET status = 'done', updated_at = ?1 WHERE id = ?2",
                    rusqlite::params![now, spot_id.to_string()],
                )?;
            }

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

            let visited_on = input
                .visited_on
                .map(|d| d.format_iso())
                .unwrap_or(current.visited_on);
            let rating = match input.rating {
                PatchField::Missing => current.rating,
                PatchField::Null => None,
                PatchField::Value(r) => Some(r.get()),
            };
            let notes = input.notes.unwrap_or(current.notes);
            let now = format_rfc3339(OffsetDateTime::now_utc())?;

            tx.execute(
                "UPDATE visits SET visited_on = ?1, rating = ?2, notes = ?3, updated_at = ?4
                 WHERE id = ?5",
                rusqlite::params![visited_on, rating, notes, now, id.to_string()],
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
        "SELECT id, spot_id, visited_on, rating, notes, created_at, updated_at
         FROM visits
         WHERE spot_id = ?1
         ORDER BY visited_on DESC, created_at DESC, id DESC",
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
        "SELECT spot_id, rating
         FROM visits
         WHERE spot_id IN ({placeholders})
         ORDER BY spot_id ASC, visited_on DESC, created_at DESC, id DESC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let params: Vec<String> = spot_ids.iter().map(ToString::to_string).collect();
    let mut rows = stmt.query(rusqlite::params_from_iter(params.iter()))?;
    while let Some(row) = rows.next()? {
        let sid_str: String = row.get(0)?;
        let rating: Option<u8> = row.get(1)?;
        let sid = SpotId::from_str(&sid_str)
            .map_err(|e| StorageError::Internal(format!("corrupt spot_id: {e}")))?;
        let agg = map.entry(sid).or_default();
        agg.count += 1;
        if agg.last_rating.is_none() && rating.is_some() {
            agg.last_rating = rating;
        }
    }
    Ok(map)
}

fn fetch_visit_by_id(conn: &Connection, id: VisitId) -> Result<Option<Visit>, StorageError> {
    conn.query_row(
        "SELECT id, spot_id, visited_on, rating, notes, created_at, updated_at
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
    let created_str: String = row.get(5)?;
    let updated_str: String = row.get(6)?;

    let id = VisitId::from_str(&id_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let spot_id = SpotId::from_str(&spot_id_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(1, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let created_at = parse_rfc3339(&created_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(5, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let updated_at = parse_rfc3339(&updated_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(6, rusqlite::types::Type::Text, Box::new(e))
    })?;

    Ok(Visit {
        id,
        spot_id,
        visited_on: row.get(2)?,
        rating: row.get(3)?,
        notes: row.get(4)?,
        created_at,
        updated_at,
    })
}
