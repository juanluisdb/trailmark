use std::collections::{HashMap, HashSet};
use std::str::FromStr;

use rusqlite::{Connection, OptionalExtension, Row, TransactionBehavior};
use time::OffsetDateTime;

use domain::{DomainError, List, ListId, ListName, SpotId};

use crate::link_repo::is_unique_violation;
use crate::spot_repo::fetch_spot_by_id;
use crate::{Storage, StorageError, format_rfc3339, parse_rfc3339};

impl Storage {
    pub async fn list_lists(&self) -> Result<Vec<List>, StorageError> {
        self.run(|conn| {
            let mut stmt = conn.prepare(
                "SELECT l.id, l.name, l.created_at, l.updated_at, COUNT(sl.spot_id) AS spot_count
                 FROM lists l
                 LEFT JOIN spot_lists sl ON sl.list_id = l.id
                 GROUP BY l.id
                 ORDER BY l.name_norm ASC",
            )?;
            let rows = stmt.query_map([], row_to_list)?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(StorageError::from)
        })
        .await
    }

    pub async fn create_list(&self, name: ListName) -> Result<List, StorageError> {
        self.run(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let id = ListId::new();
            let now = format_rfc3339(OffsetDateTime::now_utc())?;

            let res = tx.execute(
                "INSERT INTO lists (id, name, name_norm, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                rusqlite::params![id.to_string(), name.display(), name.norm(), now, now],
            );
            if let Err(err) = res {
                if is_unique_violation(&err) {
                    return Err(DomainError::Conflict(format!(
                        "list '{}' already exists",
                        name.display()
                    ))
                    .into());
                }
                return Err(err.into());
            }

            let created = fetch_list_by_id(&tx, id)?
                .ok_or_else(|| StorageError::Internal("inserted list missing".into()))?;
            tx.commit()?;
            Ok(created)
        })
        .await
    }

    pub async fn rename_list(&self, id: ListId, name: ListName) -> Result<List, StorageError> {
        self.run(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            if fetch_list_by_id(&tx, id)?.is_none() {
                return Err(DomainError::NotFound(format!("list {id}")).into());
            }
            let now = format_rfc3339(OffsetDateTime::now_utc())?;
            let res = tx.execute(
                "UPDATE lists SET name = ?1, name_norm = ?2, updated_at = ?3 WHERE id = ?4",
                rusqlite::params![name.display(), name.norm(), now, id.to_string()],
            );
            if let Err(err) = res {
                if is_unique_violation(&err) {
                    return Err(DomainError::Conflict(format!(
                        "list '{}' already exists",
                        name.display()
                    ))
                    .into());
                }
                return Err(err.into());
            }

            let updated = fetch_list_by_id(&tx, id)?
                .ok_or_else(|| StorageError::Internal("updated list missing".into()))?;
            tx.commit()?;
            Ok(updated)
        })
        .await
    }

    pub async fn delete_list(&self, id: ListId) -> Result<(), StorageError> {
        self.run(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let affected = tx.execute("DELETE FROM lists WHERE id = ?1", [id.to_string()])?;
            if affected == 0 {
                return Err(DomainError::NotFound(format!("list {id}")).into());
            }
            tx.commit()?;
            Ok(())
        })
        .await
    }

    pub async fn set_spot_lists(
        &self,
        spot_id: SpotId,
        list_ids: Vec<ListId>,
    ) -> Result<Vec<ListId>, StorageError> {
        self.run(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            if fetch_spot_by_id(&tx, spot_id)?.is_none() {
                return Err(DomainError::NotFound(format!("spot {spot_id}")).into());
            }

            let mut deduped = Vec::new();
            let mut seen = HashSet::new();
            for list_id in list_ids {
                if seen.insert(list_id) {
                    if fetch_list_by_id(&tx, list_id)?.is_none() {
                        return Err(DomainError::NotFound(format!("list {list_id}")).into());
                    }
                    deduped.push(list_id);
                }
            }

            tx.execute(
                "DELETE FROM spot_lists WHERE spot_id = ?1",
                [spot_id.to_string()],
            )?;
            for list_id in &deduped {
                tx.execute(
                    "INSERT INTO spot_lists (spot_id, list_id) VALUES (?1, ?2)",
                    rusqlite::params![spot_id.to_string(), list_id.to_string()],
                )?;
            }

            let now = format_rfc3339(OffsetDateTime::now_utc())?;
            tx.execute(
                "UPDATE spots SET updated_at = ?1 WHERE id = ?2",
                rusqlite::params![now, spot_id.to_string()],
            )?;
            let sorted = fetch_list_ids_for_spot(&tx, spot_id)?;
            tx.commit()?;
            Ok(sorted)
        })
        .await
    }

    pub async fn add_spot_to_list(
        &self,
        list_id: ListId,
        spot_id: SpotId,
    ) -> Result<(), StorageError> {
        self.run(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            if fetch_list_by_id(&tx, list_id)?.is_none() {
                return Err(DomainError::NotFound(format!("list {list_id}")).into());
            }
            if fetch_spot_by_id(&tx, spot_id)?.is_none() {
                return Err(DomainError::NotFound(format!("spot {spot_id}")).into());
            }
            tx.execute(
                "INSERT OR IGNORE INTO spot_lists (spot_id, list_id) VALUES (?1, ?2)",
                rusqlite::params![spot_id.to_string(), list_id.to_string()],
            )?;
            tx.commit()?;
            Ok(())
        })
        .await
    }

    pub async fn remove_spot_from_list(
        &self,
        list_id: ListId,
        spot_id: SpotId,
    ) -> Result<(), StorageError> {
        self.run(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            if fetch_list_by_id(&tx, list_id)?.is_none() {
                return Err(DomainError::NotFound(format!("list {list_id}")).into());
            }
            tx.execute(
                "DELETE FROM spot_lists WHERE spot_id = ?1 AND list_id = ?2",
                rusqlite::params![spot_id.to_string(), list_id.to_string()],
            )?;
            tx.commit()?;
            Ok(())
        })
        .await
    }
}

pub(crate) fn fetch_list_ids_for_spot(
    conn: &Connection,
    spot_id: SpotId,
) -> Result<Vec<ListId>, StorageError> {
    let mut stmt = conn.prepare(
        "SELECT sl.list_id
         FROM spot_lists sl
         JOIN lists l ON l.id = sl.list_id
         WHERE sl.spot_id = ?1
         ORDER BY l.name_norm ASC",
    )?;
    let rows = stmt.query_map([spot_id.to_string()], |row| {
        let id_str: String = row.get(0)?;
        ListId::from_str(&id_str).map_err(|e| {
            rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
        })
    })?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(StorageError::from)
}

pub(crate) fn fetch_list_ids_for_spots(
    conn: &Connection,
    spot_ids: &[SpotId],
) -> Result<HashMap<SpotId, Vec<ListId>>, StorageError> {
    let mut map: HashMap<SpotId, Vec<ListId>> = HashMap::new();
    if spot_ids.is_empty() {
        return Ok(map);
    }
    let placeholders = vec!["?"; spot_ids.len()].join(",");
    let sql = format!(
        "SELECT sl.spot_id, sl.list_id
         FROM spot_lists sl
         JOIN lists l ON l.id = sl.list_id
         WHERE sl.spot_id IN ({placeholders})
         ORDER BY l.name_norm ASC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let params: Vec<String> = spot_ids.iter().map(ToString::to_string).collect();
    let mut rows = stmt.query(rusqlite::params_from_iter(params.iter()))?;
    while let Some(row) = rows.next()? {
        let sid_str: String = row.get(0)?;
        let lid_str: String = row.get(1)?;
        let sid = SpotId::from_str(&sid_str)
            .map_err(|e| StorageError::Internal(format!("corrupt spot_id: {e}")))?;
        let lid = ListId::from_str(&lid_str)
            .map_err(|e| StorageError::Internal(format!("corrupt list_id: {e}")))?;
        map.entry(sid).or_default().push(lid);
    }
    Ok(map)
}

pub(crate) fn fetch_list_by_id(
    conn: &Connection,
    id: ListId,
) -> Result<Option<List>, StorageError> {
    conn.query_row(
        "SELECT l.id, l.name, l.created_at, l.updated_at, COUNT(sl.spot_id) AS spot_count
         FROM lists l
         LEFT JOIN spot_lists sl ON sl.list_id = l.id
         WHERE l.id = ?1
         GROUP BY l.id",
        [id.to_string()],
        row_to_list,
    )
    .optional()
    .map_err(StorageError::from)
}

fn row_to_list(row: &Row<'_>) -> Result<List, rusqlite::Error> {
    let id_str: String = row.get(0)?;
    let created_str: String = row.get(2)?;
    let updated_str: String = row.get(3)?;
    let spot_count: u32 = row.get(4)?;

    let id = ListId::from_str(&id_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let created_at = parse_rfc3339(&created_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(2, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let updated_at = parse_rfc3339(&updated_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(3, rusqlite::types::Type::Text, Box::new(e))
    })?;

    Ok(List {
        id,
        name: row.get(1)?,
        spot_count,
        created_at,
        updated_at,
    })
}
