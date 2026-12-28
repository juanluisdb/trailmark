use std::collections::HashMap;
use std::str::FromStr;

use rusqlite::{Connection, OptionalExtension, Row, TransactionBehavior};
use time::OffsetDateTime;

use domain::{
    DomainError, ParsedGpx, SpotId, SpotTrack, TrackBBox, TrackId, TrackName, TrackPoint,
    TrackWaypoint, decompress_gpx,
};

use crate::link_repo::is_unique_violation;
use crate::spot_repo::fetch_spot_by_id;
use crate::{Storage, StorageError, format_rfc3339, parse_rfc3339};

#[derive(Debug, Clone, Default)]
pub(crate) struct TrackAggregate {
    pub count: u32,
    pub primary_distance_m: Option<f64>,
    pub primary_elevation_gain_m: Option<f64>,
    pub primary_is_loop: Option<bool>,
    pub primary_preview_coords: Option<Vec<[f64; 2]>>,
}

impl Storage {
    pub async fn create_track(
        &self,
        spot_id: SpotId,
        parsed: ParsedGpx,
    ) -> Result<SpotTrack, StorageError> {
        self.run(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            if fetch_spot_by_id(&tx, spot_id)?.is_none() {
                return Err(DomainError::NotFound(format!("spot {spot_id}")).into());
            }

            let id = TrackId::new();
            let now = format_rfc3339(OffsetDateTime::now_utc())?;
            let preview_json = serde_json::to_string(&parsed.preview_coords)
                .map_err(|e| StorageError::Internal(format!("serialize preview coords: {e}")))?;
            let detail_json = serde_json::to_string(&parsed.detail_points)
                .map_err(|e| StorageError::Internal(format!("serialize detail points: {e}")))?;
            let waypoints_json = serde_json::to_string(&parsed.waypoints)
                .map_err(|e| StorageError::Internal(format!("serialize waypoints: {e}")))?;

            let res = tx.execute(
                "INSERT INTO spot_tracks (
                    id, spot_id, name, filename, sha256,
                    distance_m, elevation_gain_m, elevation_loss_m, min_ele_m, max_ele_m,
                    start_lat, start_lng, end_lat, end_lng,
                    min_lat, max_lat, min_lng, max_lng,
                    is_loop, point_count,
                    preview_coords_json, detail_points_json, waypoints_json, gpx_gzip,
                    created_at, updated_at
                 ) VALUES (
                    ?1, ?2, ?3, ?4, ?5,
                    ?6, ?7, ?8, ?9, ?10,
                    ?11, ?12, ?13, ?14,
                    ?15, ?16, ?17, ?18,
                    ?19, ?20,
                    ?21, ?22, ?23, ?24,
                    ?25, ?26
                 )",
                rusqlite::params![
                    id.to_string(),
                    spot_id.to_string(),
                    parsed.name.as_str(),
                    parsed.filename,
                    parsed.sha256.as_slice(),
                    parsed.distance_m,
                    parsed.elevation_gain_m,
                    parsed.elevation_loss_m,
                    parsed.min_ele_m,
                    parsed.max_ele_m,
                    parsed.start_lat,
                    parsed.start_lng,
                    parsed.end_lat,
                    parsed.end_lng,
                    parsed.bbox.min_lat,
                    parsed.bbox.max_lat,
                    parsed.bbox.min_lng,
                    parsed.bbox.max_lng,
                    i64::from(parsed.is_loop),
                    i64::from(parsed.point_count),
                    preview_json,
                    detail_json,
                    waypoints_json,
                    parsed.gpx_gzip,
                    now,
                    now,
                ],
            );

            if let Err(err) = res {
                if is_unique_violation(&err) {
                    return Err(DomainError::Conflict(
                        "this GPX track is already attached to this spot".into(),
                    )
                    .into());
                }
                return Err(err.into());
            }

            let created = fetch_track_by_id(&tx, id)?
                .ok_or_else(|| StorageError::Internal("inserted track missing".into()))?;
            tx.commit()?;
            Ok(created)
        })
        .await
    }

    pub async fn rename_track(
        &self,
        id: TrackId,
        name: TrackName,
    ) -> Result<SpotTrack, StorageError> {
        self.run(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let now = format_rfc3339(OffsetDateTime::now_utc())?;
            let affected = tx.execute(
                "UPDATE spot_tracks SET name = ?1, updated_at = ?2 WHERE id = ?3",
                rusqlite::params![name.as_str(), now, id.to_string()],
            )?;
            if affected == 0 {
                return Err(DomainError::NotFound(format!("track {id}")).into());
            }
            let updated = fetch_track_by_id(&tx, id)?
                .ok_or_else(|| StorageError::Internal("updated track missing".into()))?;
            tx.commit()?;
            Ok(updated)
        })
        .await
    }

    pub async fn delete_track(&self, id: TrackId) -> Result<(), StorageError> {
        self.run(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let affected = tx.execute("DELETE FROM spot_tracks WHERE id = ?1", [id.to_string()])?;
            if affected == 0 {
                return Err(DomainError::NotFound(format!("track {id}")).into());
            }
            tx.commit()?;
            Ok(())
        })
        .await
    }

    pub async fn get_track_gpx(&self, id: TrackId) -> Result<(String, Vec<u8>), StorageError> {
        let (filename, gzip) = self
            .run(move |conn| {
                let row = conn
                    .query_row(
                        "SELECT filename, gpx_gzip FROM spot_tracks WHERE id = ?1",
                        [id.to_string()],
                        |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)),
                    )
                    .optional()?;
                let Some((filename, gzip)) = row else {
                    return Err(DomainError::NotFound(format!("track {id}")).into());
                };
                Ok((filename, gzip))
            })
            .await?;

        let raw = tokio::task::spawn_blocking(move || decompress_gpx(&gzip))
            .await
            .map_err(|e| StorageError::Internal(format!("gpx decompress worker failed: {e}")))?
            .map_err(|e| StorageError::Internal(format!("corrupt stored gpx payload: {e}")))?;

        Ok((filename, raw))
    }
}

pub(crate) fn fetch_tracks_for_spot(
    conn: &Connection,
    spot_id: SpotId,
) -> Result<Vec<SpotTrack>, StorageError> {
    let mut stmt = conn.prepare(
        "SELECT id, spot_id, name, filename,
                distance_m, elevation_gain_m, elevation_loss_m, min_ele_m, max_ele_m,
                start_lat, start_lng, end_lat, end_lng,
                min_lat, max_lat, min_lng, max_lng,
                is_loop, point_count,
                preview_coords_json, detail_points_json, waypoints_json,
                created_at, updated_at
         FROM spot_tracks
         WHERE spot_id = ?1
         ORDER BY created_at ASC, id ASC",
    )?;
    let rows = stmt.query_map([spot_id.to_string()], row_to_track)?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(StorageError::from)
}

pub(crate) fn fetch_track_summaries_for_spots(
    conn: &Connection,
    spot_ids: &[SpotId],
) -> Result<HashMap<SpotId, TrackAggregate>, StorageError> {
    if spot_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let placeholders = vec!["?"; spot_ids.len()].join(", ");
    let sql = format!(
        "SELECT spot_id, distance_m, elevation_gain_m, is_loop, preview_coords_json
         FROM spot_tracks
         WHERE spot_id IN ({placeholders})
         ORDER BY created_at ASC, id ASC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let id_strings: Vec<String> = spot_ids.iter().map(ToString::to_string).collect();
    let mut rows = stmt.query(rusqlite::params_from_iter(id_strings.iter()))?;

    let mut out: HashMap<SpotId, TrackAggregate> = HashMap::new();
    while let Some(row) = rows.next()? {
        let spot_id_str: String = row.get(0)?;
        let spot_id = SpotId::from_str(&spot_id_str)
            .map_err(|e| StorageError::Internal(format!("invalid spot_id in spot_tracks: {e}")))?;
        let distance_m: f64 = row.get(1)?;
        let elevation_gain_m: Option<f64> = row.get(2)?;
        let is_loop: i64 = row.get(3)?;
        let preview_json: String = row.get(4)?;

        let entry = out.entry(spot_id).or_default();
        if entry.count == 0 {
            let preview_coords: Vec<[f64; 2]> = serde_json::from_str(&preview_json)
                .map_err(|e| StorageError::Internal(format!("parse preview_coords_json: {e}")))?;
            entry.primary_distance_m = Some(distance_m);
            entry.primary_elevation_gain_m = elevation_gain_m;
            entry.primary_is_loop = Some(is_loop != 0);
            entry.primary_preview_coords = Some(preview_coords);
        }
        entry.count = entry.count.saturating_add(1);
    }
    Ok(out)
}

fn fetch_track_by_id(conn: &Connection, id: TrackId) -> Result<Option<SpotTrack>, StorageError> {
    conn.query_row(
        "SELECT id, spot_id, name, filename,
                distance_m, elevation_gain_m, elevation_loss_m, min_ele_m, max_ele_m,
                start_lat, start_lng, end_lat, end_lng,
                min_lat, max_lat, min_lng, max_lng,
                is_loop, point_count,
                preview_coords_json, detail_points_json, waypoints_json,
                created_at, updated_at
         FROM spot_tracks WHERE id = ?1",
        [id.to_string()],
        row_to_track,
    )
    .optional()
    .map_err(StorageError::from)
}

fn row_to_track(row: &Row<'_>) -> Result<SpotTrack, rusqlite::Error> {
    let id_str: String = row.get(0)?;
    let spot_id_str: String = row.get(1)?;
    let preview_json: String = row.get(19)?;
    let detail_json: String = row.get(20)?;
    let waypoints_json: String = row.get(21)?;
    let created_str: String = row.get(22)?;
    let updated_str: String = row.get(23)?;

    let id = TrackId::from_str(&id_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let spot_id = SpotId::from_str(&spot_id_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(1, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let preview_coords: Vec<[f64; 2]> = serde_json::from_str(&preview_json).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(19, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let detail_points: Vec<TrackPoint> = serde_json::from_str(&detail_json).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(20, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let waypoints: Vec<TrackWaypoint> = serde_json::from_str(&waypoints_json).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(21, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let created_at = parse_rfc3339(&created_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(22, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let updated_at = parse_rfc3339(&updated_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(23, rusqlite::types::Type::Text, Box::new(e))
    })?;

    Ok(SpotTrack {
        id,
        spot_id,
        name: row.get(2)?,
        filename: row.get(3)?,
        distance_m: row.get(4)?,
        elevation_gain_m: row.get(5)?,
        elevation_loss_m: row.get(6)?,
        min_ele_m: row.get(7)?,
        max_ele_m: row.get(8)?,
        start_lat: row.get(9)?,
        start_lng: row.get(10)?,
        end_lat: row.get(11)?,
        end_lng: row.get(12)?,
        bbox: TrackBBox {
            min_lat: row.get(13)?,
            max_lat: row.get(14)?,
            min_lng: row.get(15)?,
            max_lng: row.get(16)?,
        },
        is_loop: row.get::<_, i64>(17)? != 0,
        point_count: row.get::<_, u32>(18)?,
        preview_coords,
        detail_points,
        waypoints,
        created_at,
        updated_at,
    })
}

#[cfg(test)]
mod tests {
    use domain::{
        Coordinates, CreateSpotInput, DomainError, ListSpotsFilter, SpotTitle, TrackName, parse_gpx,
    };

    use crate::{Storage, StorageError};

    const SAMPLE_GPX: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1">
  <wpt lat="42.2400" lon="1.7030"><ele>1650</ele><name>Parking</name></wpt>
  <trk>
    <name>Pedraforca Loop</name>
    <trkseg>
      <trkpt lat="42.2400" lon="1.7030"><ele>1650</ele></trkpt>
      <trkpt lat="42.2430" lon="1.7050"><ele>2150</ele></trkpt>
      <trkpt lat="42.2402" lon="1.7031"><ele>1650</ele></trkpt>
    </trkseg>
  </trk>
</gpx>"#;

    #[tokio::test]
    async fn track_crud_dedupe_cascade_and_summary_aggregation() {
        let storage = Storage::open_in_memory().unwrap();
        let spot = storage
            .create_spot(CreateSpotInput {
                title: SpotTitle::parse("Pedraforca").unwrap(),
                location_label: Some("Saldes, Spain".into()),
                coords: Coordinates::new(42.2400, 1.7030).unwrap(),
                summary: None,
                list_ids: vec![],
                links: vec![],
            })
            .await
            .unwrap();

        let parsed = parse_gpx(SAMPLE_GPX.as_bytes(), None, Some("pedraforca.gpx")).unwrap();
        let track = storage
            .create_track(spot.spot.id, parsed.clone())
            .await
            .unwrap();
        assert_eq!(track.name, "Pedraforca Loop");
        assert_eq!(track.waypoints.len(), 1);

        // Duplicate sha256 on same spot returns Conflict.
        let dup = storage.create_track(spot.spot.id, parsed).await;
        assert!(matches!(
            dup,
            Err(StorageError::Domain(DomainError::Conflict(_)))
        ));

        // SpotSummary carries primary track stats and preview geometry.
        let listed = storage
            .list_spots(ListSpotsFilter::default())
            .await
            .unwrap();
        assert_eq!(listed.items.len(), 1);
        assert_eq!(listed.items[0].track_count, 1);
        assert_eq!(listed.items[0].primary_distance_m, Some(track.distance_m));
        assert_eq!(listed.items[0].primary_elevation_gain_m, Some(500.0));
        assert_eq!(listed.items[0].primary_is_loop, Some(true));
        assert!(
            listed.items[0]
                .primary_preview_coords
                .as_ref()
                .unwrap()
                .len()
                >= 3
        );

        // Rename and lossless GPX download round-trip.
        let renamed = storage
            .rename_track(track.id, TrackName::parse("Normal Circular").unwrap())
            .await
            .unwrap();
        assert_eq!(renamed.name, "Normal Circular");
        let (filename, raw) = storage.get_track_gpx(track.id).await.unwrap();
        assert_eq!(filename, "pedraforca.gpx");
        assert_eq!(raw, SAMPLE_GPX.as_bytes());

        // SpotDetail returns tracks.
        let detail = storage.get_spot(spot.spot.id).await.unwrap();
        assert_eq!(detail.tracks.len(), 1);
        assert_eq!(detail.tracks[0].name, "Normal Circular");

        // Second distinct track increments track_count while keeping earliest track as primary.
        let variant_gpx = r#"<gpx version="1.1"><trk><name>Short Variant</name><trkseg>
            <trkpt lat="42.2400" lon="1.7030"><ele>1650</ele></trkpt>
            <trkpt lat="42.2550" lon="1.7150"><ele>2450</ele></trkpt>
        </trkseg></trk></gpx>"#;
        let variant = storage
            .create_track(
                spot.spot.id,
                parse_gpx(variant_gpx.as_bytes(), None, Some("variant.gpx")).unwrap(),
            )
            .await
            .unwrap();

        let listed_two = storage
            .list_spots(ListSpotsFilter::default())
            .await
            .unwrap();
        assert_eq!(listed_two.items[0].track_count, 2);
        assert_eq!(
            listed_two.items[0].primary_distance_m,
            Some(track.distance_m)
        );
        assert_eq!(listed_two.items[0].primary_elevation_gain_m, Some(500.0));

        // Direct delete_track removes only the targeted track.
        storage.delete_track(variant.id).await.unwrap();
        assert!(matches!(
            storage.delete_track(variant.id).await,
            Err(StorageError::Domain(DomainError::NotFound(_)))
        ));
        let detail_after_delete = storage.get_spot(spot.spot.id).await.unwrap();
        assert_eq!(detail_after_delete.tracks.len(), 1);
        assert_eq!(detail_after_delete.tracks[0].id, track.id);

        // Deleting spot cascades to remaining tracks.
        storage.delete_spot(spot.spot.id).await.unwrap();
        assert!(matches!(
            storage.get_track_gpx(track.id).await,
            Err(StorageError::Domain(DomainError::NotFound(_)))
        ));
    }

    #[tokio::test]
    async fn migration_005_upgrades_existing_v4_db() {
        let dir = std::env::temp_dir().join(format!("trailmark-mig5-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("test.db");

        {
            let conn = rusqlite::Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);",
            )
            .unwrap();
            for (v, name, sql) in [
                (1, "001_spots", include_str!("../migrations/001_spots.sql")),
                (
                    2,
                    "002_links_lists_visits_fts",
                    include_str!("../migrations/002_links_lists_visits_fts.sql"),
                ),
                (
                    3,
                    "003_location_and_link_title",
                    include_str!("../migrations/003_location_and_link_title.sql"),
                ),
                (
                    4,
                    "004_spot_creations",
                    include_str!("../migrations/004_spot_creations.sql"),
                ),
            ] {
                conn.execute_batch(sql).unwrap();
                conn.execute(
                    "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?1, ?2, '2026-12-27T00:00:00Z')",
                    rusqlite::params![v, name],
                )
                .unwrap();
            }

            conn.execute_batch(
                "INSERT INTO spots (id, title, lat, lng, status, created_at, updated_at) VALUES
                    ('01950000-0000-7000-8000-000000000001', 'Want Spot', 42.1, 2.1, 'want_to_go', '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z'),
                    ('01950000-0000-7000-8000-000000000002', 'Done No Visits', 42.2, 2.2, 'done', '2026-12-20T00:00:00Z', '2026-12-21T00:00:00Z'),
                    ('01950000-0000-7000-8000-000000000003', 'Done With Visit', 42.3, 2.3, 'done', '2026-12-20T00:00:00Z', '2026-12-22T00:00:00Z');
                 INSERT INTO visits (id, spot_id, visited_on, rating, notes, created_at, updated_at) VALUES
                    ('01950000-0000-7000-8000-000000000010', '01950000-0000-7000-8000-000000000003', '2026-12-22', 5, 'Great ridge', '2026-12-22T00:00:00Z', '2026-12-22T00:00:00Z');",
            )
            .unwrap();
        }

        let storage = Storage::open_file(&db_path).unwrap();

        let want_id: domain::SpotId = "01950000-0000-7000-8000-000000000001".parse().unwrap();
        let done_backfill_id: domain::SpotId =
            "01950000-0000-7000-8000-000000000002".parse().unwrap();
        let done_existing_id: domain::SpotId =
            "01950000-0000-7000-8000-000000000003".parse().unwrap();

        assert!(storage.get_spot(want_id).await.unwrap().visits.is_empty());

        let backfilled = storage.get_spot(done_backfill_id).await.unwrap();
        assert_eq!(backfilled.visits.len(), 1);
        assert_eq!(backfilled.visits[0].visited_on, None);
        assert_eq!(backfilled.visits[0].track_id, None);

        let preserved = storage.get_spot(done_existing_id).await.unwrap();
        assert_eq!(preserved.visits.len(), 1);
        assert_eq!(
            preserved.visits[0].visited_on.as_deref(),
            Some("2026-12-22")
        );
        assert_eq!(preserved.visits[0].notes, "Great ridge");
        assert_eq!(preserved.visits[0].track_id, None);

        let parsed = parse_gpx(SAMPLE_GPX.as_bytes(), None, Some("a.gpx")).unwrap();
        let track = storage.create_track(want_id, parsed).await.unwrap();
        assert_eq!(track.spot_id, want_id);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
