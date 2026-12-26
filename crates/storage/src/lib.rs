use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::Connection;
use thiserror::Error;
use tokio::sync::{mpsc, oneshot};

use domain::DomainError;

pub mod link_repo;
pub mod list_repo;
pub mod spot_repo;
pub mod visit_repo;

#[derive(Debug, Error)]
pub enum StorageError {
    #[error(transparent)]
    Domain(#[from] DomainError),
    #[error("database error: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("storage worker stopped unexpectedly")]
    WorkerClosed,
    #[error("internal data error: {0}")]
    Internal(String),
}

type Job = Box<dyn FnOnce(&mut Connection) + Send + 'static>;

#[derive(Clone)]
pub struct Storage {
    tx: mpsc::Sender<Job>,
}

struct Migration {
    version: i64,
    name: &'static str,
    sql: &'static str,
}

const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        name: "001_spots",
        sql: include_str!("../migrations/001_spots.sql"),
    },
    Migration {
        version: 2,
        name: "002_links_lists_visits_fts",
        sql: include_str!("../migrations/002_links_lists_visits_fts.sql"),
    },
];

impl Storage {
    pub fn open_file(path: impl AsRef<Path>) -> Result<Self, StorageError> {
        let path = path.as_ref().to_path_buf();
        if let Some(parent) = path.parent()
            && !parent.as_os_str().is_empty()
        {
            std::fs::create_dir_all(parent)
                .map_err(|e| StorageError::Internal(format!("create db dir failed: {e}")))?;
        }
        let conn = Connection::open(&path)?;
        Self::from_connection(conn, true)
    }

    pub fn open_in_memory() -> Result<Self, StorageError> {
        let conn = Connection::open_in_memory()?;
        Self::from_connection(conn, false)
    }

    fn from_connection(mut conn: Connection, file_backed: bool) -> Result<Self, StorageError> {
        configure_connection(&conn, file_backed)?;
        run_migrations(&mut conn)?;

        let (tx, mut rx) = mpsc::channel::<Job>(64);
        std::thread::Builder::new()
            .name("sqlite-worker".into())
            .spawn(move || {
                while let Some(job) = rx.blocking_recv() {
                    job(&mut conn);
                }
            })
            .map_err(|e| StorageError::Internal(format!("spawn sqlite worker failed: {e}")))?;

        Ok(Self { tx })
    }

    pub(crate) async fn run<F, T>(&self, f: F) -> Result<T, StorageError>
    where
        F: FnOnce(&mut Connection) -> Result<T, StorageError> + Send + 'static,
        T: Send + 'static,
    {
        let (reply_tx, reply_rx) = oneshot::channel();
        let job: Job = Box::new(move |conn| {
            let _ = reply_tx.send(f(conn));
        });
        self.tx
            .send(job)
            .await
            .map_err(|_| StorageError::WorkerClosed)?;
        reply_rx.await.map_err(|_| StorageError::WorkerClosed)?
    }

    pub async fn backup_to(&self, dest: PathBuf) -> Result<(), StorageError> {
        self.run(move |conn| {
            if let Some(parent) = dest.parent()
                && !parent.as_os_str().is_empty()
            {
                std::fs::create_dir_all(parent)
                    .map_err(|e| StorageError::Internal(format!("create backup dir failed: {e}")))?;
            }
            let mut dst = Connection::open(&dest)?;
            let backup = rusqlite::backup::Backup::new(conn, &mut dst)?;
            backup.run_to_completion(100, Duration::from_millis(10), None)?;
            Ok(())
        })
        .await
    }
}

fn configure_connection(conn: &Connection, file_backed: bool) -> Result<(), StorageError> {
    conn.pragma_update(None, "foreign_keys", "ON")?;
    if file_backed {
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
    }
    conn.pragma_update(None, "busy_timeout", 5000)?;
    Ok(())
}

fn run_migrations(conn: &mut Connection) -> Result<(), StorageError> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            applied_at TEXT NOT NULL
        );",
    )?;

    for migration in MIGRATIONS {
        let applied: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE version = ?1)",
            [migration.version],
            |row| row.get(0),
        )?;
        if applied {
            continue;
        }
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        tx.execute_batch(migration.sql)?;
        let now = format_rfc3339(time::OffsetDateTime::now_utc())?;
        tx.execute(
            "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?1, ?2, ?3)",
            rusqlite::params![migration.version, migration.name, now],
        )?;
        tx.commit()?;
    }
    Ok(())
}

pub(crate) fn format_rfc3339(dt: time::OffsetDateTime) -> Result<String, StorageError> {
    dt.format(&time::format_description::well_known::Rfc3339)
        .map_err(|e| StorageError::Internal(format!("format timestamp failed: {e}")))
}

pub(crate) fn parse_rfc3339(raw: &str) -> Result<time::OffsetDateTime, StorageError> {
    time::OffsetDateTime::parse(raw, &time::format_description::well_known::Rfc3339)
        .map_err(|e| StorageError::Internal(format!("invalid stored timestamp '{raw}': {e}")))
}
