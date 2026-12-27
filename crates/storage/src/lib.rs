use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::Connection;
use thiserror::Error;
use tokio::sync::{mpsc, oneshot};

use domain::DomainError;

pub mod link_repo;
pub mod list_repo;
pub mod spot_repo;
pub mod track_repo;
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
    Migration {
        version: 3,
        name: "003_location_and_link_title",
        sql: include_str!("../migrations/003_location_and_link_title.sql"),
    },
    Migration {
        version: 4,
        name: "004_spot_creations",
        sql: include_str!("../migrations/004_spot_creations.sql"),
    },
    Migration {
        version: 5,
        name: "005_spot_tracks",
        sql: include_str!("../migrations/005_spot_tracks.sql"),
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
        self.run(move |conn| backup_connection_atomic(conn, &dest))
            .await
    }

    /// Backs up an existing SQLite file in read-only mode to `dest` via a temp file + atomic rename.
    pub fn backup_file_read_only(
        src: impl AsRef<Path>,
        dest: impl AsRef<Path>,
    ) -> Result<(), StorageError> {
        let src = src.as_ref();
        let dest = dest.as_ref();

        if !src.is_file() {
            return Err(DomainError::NotFound(format!(
                "source database '{}' does not exist",
                src.display()
            ))
            .into());
        }

        let canonical_src = std::fs::canonicalize(src)
            .map_err(|e| StorageError::Internal(format!("resolve source path failed: {e}")))?;
        if let Ok(canonical_dest) = std::fs::canonicalize(dest)
            && canonical_src == canonical_dest
        {
            return Err(DomainError::Validation(
                "backup destination must not be the same file as the source database".into(),
            )
            .into());
        }

        let conn = Connection::open_with_flags(
            &canonical_src,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        conn.pragma_update(None, "busy_timeout", 5000)?;
        backup_connection_atomic(&conn, dest)
    }
}

fn backup_connection_atomic(src: &Connection, dest: &Path) -> Result<(), StorageError> {
    let parent = dest
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    std::fs::create_dir_all(parent)
        .map_err(|e| StorageError::Internal(format!("create backup dir failed: {e}")))?;

    let tmp_name = format!(
        ".{}.tmp-{}",
        dest.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("hiking-backup"),
        uuid::Uuid::now_v7()
    );
    let tmp_path = parent.join(tmp_name);

    let copy_result = (|| -> Result<(), StorageError> {
        let mut dst = Connection::open(&tmp_path)?;
        let backup = rusqlite::backup::Backup::new(src, &mut dst)?;
        backup.run_to_completion(100, Duration::from_millis(10), None)?;
        Ok(())
    })();

    if let Err(err) = copy_result {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(err);
    }

    std::fs::rename(&tmp_path, dest).map_err(|e| {
        let _ = std::fs::remove_file(&tmp_path);
        StorageError::Internal(format!("atomic backup rename failed: {e}"))
    })?;
    Ok(())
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
