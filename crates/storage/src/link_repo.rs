use std::str::FromStr;

use rusqlite::{Connection, ErrorCode, OptionalExtension, Row, TransactionBehavior};
use time::OffsetDateTime;

use domain::{
    CreateLinkInput, DomainError, LinkId, PatchField, SpotId, SpotLink, SpotUrl, UpdateLinkInput,
};

use crate::spot_repo::fetch_spot_by_id;
use crate::{Storage, StorageError, format_rfc3339, parse_rfc3339};

pub(crate) fn insert_link_in_tx(
    tx: &rusqlite::Transaction<'_>,
    spot_id: SpotId,
    input: CreateLinkInput,
    now: &str,
) -> Result<LinkId, StorageError> {
    let id = LinkId::new();
    let labels_json = serde_json::to_string(&input.labels)
        .map_err(|e| StorageError::Internal(format!("serialize labels failed: {e}")))?;

    let res = tx.execute(
        "INSERT INTO spot_links (id, spot_id, url, title, labels, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        rusqlite::params![
            id.to_string(),
            spot_id.to_string(),
            input.url.as_str(),
            input.title.as_deref(),
            labels_json,
            now,
            now,
        ],
    );
    if let Err(err) = res {
        if is_unique_violation(&err) {
            return Err(
                DomainError::Conflict("this URL is already attached to this spot".into()).into(),
            );
        }
        return Err(err.into());
    }
    Ok(id)
}

impl Storage {
    pub async fn create_link(
        &self,
        spot_id: SpotId,
        input: CreateLinkInput,
    ) -> Result<SpotLink, StorageError> {
        self.run(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            if fetch_spot_by_id(&tx, spot_id)?.is_none() {
                return Err(DomainError::NotFound(format!("spot {spot_id}")).into());
            }
            let now = format_rfc3339(OffsetDateTime::now_utc())?;
            let id = insert_link_in_tx(&tx, spot_id, input, &now)?;
            let created = fetch_link_by_id(&tx, id)?
                .ok_or_else(|| StorageError::Internal("inserted link missing".into()))?;
            tx.commit()?;
            Ok(created)
        })
        .await
    }

    pub async fn update_link(
        &self,
        id: LinkId,
        input: UpdateLinkInput,
    ) -> Result<SpotLink, StorageError> {
        self.run(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let current = fetch_link_by_id(&tx, id)?
                .ok_or_else(|| DomainError::NotFound(format!("link {id}")))?;

            let url = input
                .url
                .as_ref()
                .map(|u| u.as_str())
                .unwrap_or(current.url.as_str());
            let title = match input.title {
                PatchField::Missing => current.title.clone(),
                PatchField::Null => None,
                PatchField::Value(v) => Some(v),
            };
            let labels = input.labels.unwrap_or(current.labels);
            let labels_json = serde_json::to_string(&labels)
                .map_err(|e| StorageError::Internal(format!("serialize labels failed: {e}")))?;
            let now = format_rfc3339(OffsetDateTime::now_utc())?;

            let res = tx.execute(
                "UPDATE spot_links SET url = ?1, title = ?2, labels = ?3, updated_at = ?4 WHERE id = ?5",
                rusqlite::params![url, title.as_deref(), labels_json, now, id.to_string()],
            );
            if let Err(err) = res {
                if is_unique_violation(&err) {
                    return Err(DomainError::Conflict(
                        "this URL is already attached to this spot".into(),
                    )
                    .into());
                }
                return Err(err.into());
            }

            let updated = fetch_link_by_id(&tx, id)?
                .ok_or_else(|| StorageError::Internal("updated link missing".into()))?;
            tx.commit()?;
            Ok(updated)
        })
        .await
    }

    pub async fn delete_link(&self, id: LinkId) -> Result<(), StorageError> {
        self.run(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let affected = tx.execute("DELETE FROM spot_links WHERE id = ?1", [id.to_string()])?;
            if affected == 0 {
                return Err(DomainError::NotFound(format!("link {id}")).into());
            }
            tx.commit()?;
            Ok(())
        })
        .await
    }
}

pub(crate) fn fetch_links_for_spot(
    conn: &Connection,
    spot_id: SpotId,
) -> Result<Vec<SpotLink>, StorageError> {
    let mut stmt = conn.prepare(
        "SELECT id, spot_id, url, title, labels, created_at, updated_at
         FROM spot_links
         WHERE spot_id = ?1
         ORDER BY created_at ASC, id ASC",
    )?;
    let rows = stmt.query_map([spot_id.to_string()], row_to_link)?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(StorageError::from)
}

fn fetch_link_by_id(conn: &Connection, id: LinkId) -> Result<Option<SpotLink>, StorageError> {
    conn.query_row(
        "SELECT id, spot_id, url, title, labels, created_at, updated_at
         FROM spot_links WHERE id = ?1",
        [id.to_string()],
        row_to_link,
    )
    .optional()
    .map_err(StorageError::from)
}

fn row_to_link(row: &Row<'_>) -> Result<SpotLink, rusqlite::Error> {
    let id_str: String = row.get(0)?;
    let spot_id_str: String = row.get(1)?;
    let url_str: String = row.get(2)?;
    let title: Option<String> = row.get(3)?;
    let labels_json: String = row.get(4)?;
    let created_str: String = row.get(5)?;
    let updated_str: String = row.get(6)?;

    let id = LinkId::from_str(&id_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let spot_id = SpotId::from_str(&spot_id_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(1, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let parsed_url = SpotUrl::parse(&url_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(2, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let labels: Vec<String> = serde_json::from_str(&labels_json).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(4, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let created_at = parse_rfc3339(&created_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(5, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let updated_at = parse_rfc3339(&updated_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(6, rusqlite::types::Type::Text, Box::new(e))
    })?;

    Ok(SpotLink {
        id,
        spot_id,
        kind: parsed_url.kind(),
        url: url_str,
        title,
        labels,
        created_at,
        updated_at,
    })
}

pub(crate) fn is_unique_violation(err: &rusqlite::Error) -> bool {
    matches!(
        err,
        rusqlite::Error::SqliteFailure(e, _)
            if e.code == ErrorCode::ConstraintViolation
                && e.extended_code == rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE
    )
}
