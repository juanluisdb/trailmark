use std::io::{Read, Write};

use flate2::Compression;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use time::OffsetDateTime;
use utoipa::ToSchema;

use crate::{Coordinates, DomainError, SpotId, TrackId};

pub const MAX_GPX_BYTES: usize = 10 * 1024 * 1024;
pub const MAX_TRACK_NAME_LEN: usize = 200;
pub const MAX_PREVIEW_POINTS: usize = 80;
pub const MAX_DETAIL_POINTS: usize = 450;
pub const MAX_WAYPOINTS: usize = 200;
pub const ELEVATION_DEADBAND_M: f64 = 4.0;
const LOOP_DISTANCE_THRESHOLD_M: f64 = 250.0;
const MIN_LOOP_LENGTH_M: f64 = 500.0;
const EARTH_RADIUS_M: f64 = 6_371_000.0;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(transparent)]
pub struct TrackName(String);

impl TrackName {
    pub fn parse(raw: impl Into<String>) -> Result<Self, DomainError> {
        let trimmed = raw.into().trim().to_string();
        if trimmed.is_empty() {
            return Err(DomainError::Validation("track name cannot be empty".into()));
        }
        if trimmed.chars().count() > MAX_TRACK_NAME_LEN {
            return Err(DomainError::Validation(format!(
                "track name must be at most {MAX_TRACK_NAME_LEN} characters"
            )));
        }
        Ok(Self(trimmed))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct TrackBBox {
    pub min_lat: f64,
    pub max_lat: f64,
    pub min_lng: f64,
    pub max_lng: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct TrackPoint {
    pub lat: f64,
    pub lng: f64,
    pub ele_m: Option<f64>,
    pub dist_m: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct TrackWaypoint {
    pub name: String,
    pub desc: Option<String>,
    pub lat: f64,
    pub lng: f64,
    pub ele_m: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct SpotTrack {
    pub id: TrackId,
    pub spot_id: SpotId,
    pub name: String,
    pub filename: String,
    pub distance_m: f64,
    pub elevation_gain_m: Option<f64>,
    pub elevation_loss_m: Option<f64>,
    pub min_ele_m: Option<f64>,
    pub max_ele_m: Option<f64>,
    pub start_lat: f64,
    pub start_lng: f64,
    pub end_lat: f64,
    pub end_lng: f64,
    pub bbox: TrackBBox,
    pub is_loop: bool,
    pub point_count: u32,
    pub preview_coords: Vec<[f64; 2]>,
    pub detail_points: Vec<TrackPoint>,
    pub waypoints: Vec<TrackWaypoint>,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
    #[serde(with = "time::serde::rfc3339")]
    pub updated_at: OffsetDateTime,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct GpxPreview {
    pub name: String,
    pub filename: String,
    pub distance_m: f64,
    pub elevation_gain_m: Option<f64>,
    pub elevation_loss_m: Option<f64>,
    pub min_ele_m: Option<f64>,
    pub max_ele_m: Option<f64>,
    pub start_lat: f64,
    pub start_lng: f64,
    pub end_lat: f64,
    pub end_lng: f64,
    pub bbox: TrackBBox,
    pub is_loop: bool,
    pub point_count: u32,
    pub preview_coords: Vec<[f64; 2]>,
    pub waypoints: Vec<TrackWaypoint>,
}

impl From<ParsedGpx> for GpxPreview {
    fn from(parsed: ParsedGpx) -> Self {
        Self {
            name: parsed.name.as_str().to_string(),
            filename: parsed.filename,
            distance_m: parsed.distance_m,
            elevation_gain_m: parsed.elevation_gain_m,
            elevation_loss_m: parsed.elevation_loss_m,
            min_ele_m: parsed.min_ele_m,
            max_ele_m: parsed.max_ele_m,
            start_lat: parsed.start_lat,
            start_lng: parsed.start_lng,
            end_lat: parsed.end_lat,
            end_lng: parsed.end_lng,
            bbox: parsed.bbox,
            is_loop: parsed.is_loop,
            point_count: parsed.point_count,
            preview_coords: parsed.preview_coords,
            waypoints: parsed.waypoints,
        }
    }
}

#[derive(Debug, Clone)]
pub struct ParsedGpx {
    pub name: TrackName,
    pub filename: String,
    pub sha256: [u8; 32],
    pub distance_m: f64,
    pub elevation_gain_m: Option<f64>,
    pub elevation_loss_m: Option<f64>,
    pub min_ele_m: Option<f64>,
    pub max_ele_m: Option<f64>,
    pub start_lat: f64,
    pub start_lng: f64,
    pub end_lat: f64,
    pub end_lng: f64,
    pub bbox: TrackBBox,
    pub is_loop: bool,
    pub point_count: u32,
    pub preview_coords: Vec<[f64; 2]>,
    pub detail_points: Vec<TrackPoint>,
    pub waypoints: Vec<TrackWaypoint>,
    pub gpx_gzip: Vec<u8>,
}

#[derive(Debug, Clone, Copy)]
struct RawPoint {
    lat: f64,
    lng: f64,
    ele_m: Option<f64>,
}

pub fn parse_gpx_preview(
    raw_bytes: &[u8],
    name_override: Option<&str>,
    filename_hint: Option<&str>,
) -> Result<GpxPreview, DomainError> {
    let (preview, _) = parse_gpx_core(raw_bytes, name_override, filename_hint)?;
    Ok(preview)
}

pub fn parse_gpx(
    raw_bytes: &[u8],
    name_override: Option<&str>,
    filename_hint: Option<&str>,
) -> Result<ParsedGpx, DomainError> {
    let (preview, cumulative) = parse_gpx_core(raw_bytes, name_override, filename_hint)?;
    let detail_points = sample_detail_points(&cumulative, MAX_DETAIL_POINTS);

    let mut hasher = Sha256::new();
    hasher.update(raw_bytes);
    let sha256: [u8; 32] = hasher.finalize().into();

    let gpx_gzip = compress_gpx(raw_bytes)?;

    Ok(ParsedGpx {
        name: TrackName::parse(preview.name)?,
        filename: preview.filename,
        sha256,
        distance_m: preview.distance_m,
        elevation_gain_m: preview.elevation_gain_m,
        elevation_loss_m: preview.elevation_loss_m,
        min_ele_m: preview.min_ele_m,
        max_ele_m: preview.max_ele_m,
        start_lat: preview.start_lat,
        start_lng: preview.start_lng,
        end_lat: preview.end_lat,
        end_lng: preview.end_lng,
        bbox: preview.bbox,
        is_loop: preview.is_loop,
        point_count: preview.point_count,
        preview_coords: preview.preview_coords,
        detail_points,
        waypoints: preview.waypoints,
        gpx_gzip,
    })
}

fn parse_gpx_core(
    raw_bytes: &[u8],
    name_override: Option<&str>,
    filename_hint: Option<&str>,
) -> Result<(GpxPreview, Vec<TrackPoint>), DomainError> {
    if raw_bytes.is_empty() {
        return Err(DomainError::Validation("GPX file is empty".into()));
    }
    if raw_bytes.len() > MAX_GPX_BYTES {
        return Err(DomainError::Validation(format!(
            "GPX file exceeds maximum size of {} MiB",
            MAX_GPX_BYTES / (1024 * 1024)
        )));
    }

    let xml_str = std::str::from_utf8(raw_bytes)
        .map_err(|_| DomainError::Validation("GPX file must be valid UTF-8 XML".into()))?;
    let xml_str = xml_str.strip_prefix('\u{feff}').unwrap_or(xml_str);

    let doc = roxmltree::Document::parse_with_options(
        xml_str,
        roxmltree::ParsingOptions {
            allow_dtd: false,
            ..Default::default()
        },
    )
    .map_err(|e| DomainError::Validation(format!("invalid GPX XML: {e}")))?;

    let root = doc.root_element();
    if root.tag_name().name() != "gpx" {
        return Err(DomainError::Validation(
            "XML root element must be <gpx>".into(),
        ));
    }

    let mut segments: Vec<Vec<RawPoint>> = Vec::new();
    let mut embedded_name: Option<String> = None;

    for trk in root
        .children()
        .filter(|n| n.is_element() && n.tag_name().name() == "trk")
    {
        if embedded_name.is_none() {
            embedded_name = child_text(trk, "name");
        }
        for seg in trk
            .children()
            .filter(|n| n.is_element() && n.tag_name().name() == "trkseg")
        {
            let mut pts = Vec::new();
            for pt in seg
                .children()
                .filter(|n| n.is_element() && n.tag_name().name() == "trkpt")
            {
                pts.push(parse_point_node(pt)?);
            }
            if !pts.is_empty() {
                segments.push(pts);
            }
        }
    }

    if segments.iter().map(Vec::len).sum::<usize>() < 2 {
        segments.clear();
        for rte in root
            .children()
            .filter(|n| n.is_element() && n.tag_name().name() == "rte")
        {
            if embedded_name.is_none() {
                embedded_name = child_text(rte, "name");
            }
            let mut pts = Vec::new();
            for pt in rte
                .children()
                .filter(|n| n.is_element() && n.tag_name().name() == "rtept")
            {
                pts.push(parse_point_node(pt)?);
            }
            if !pts.is_empty() {
                segments.push(pts);
            }
        }
    }

    if embedded_name.is_none() {
        embedded_name = root
            .children()
            .find(|n| n.is_element() && n.tag_name().name() == "metadata")
            .and_then(|meta| child_text(meta, "name"));
    }

    let total_points: usize = segments.iter().map(Vec::len).sum();
    if total_points < 2 {
        return Err(DomainError::Validation(
            "GPX must contain at least 2 track or route points".into(),
        ));
    }

    let mut waypoints = Vec::new();
    for wpt in root
        .children()
        .filter(|n| n.is_element() && n.tag_name().name() == "wpt")
        .take(MAX_WAYPOINTS)
    {
        let raw = parse_point_node(wpt)?;
        let Some(name) = child_text(wpt, "name") else {
            continue;
        };
        let desc = child_text(wpt, "desc").or_else(|| child_text(wpt, "cmt"));
        waypoints.push(TrackWaypoint {
            name: truncate_chars(&name, 120),
            desc: desc.map(|d| truncate_chars(&d, 400)),
            lat: round6(raw.lat),
            lng: round6(raw.lng),
            ele_m: raw.ele_m.map(round1),
        });
    }

    let mut cumulative: Vec<TrackPoint> = Vec::with_capacity(total_points);
    let mut dist_m = 0.0_f64;
    let mut min_lat = f64::INFINITY;
    let mut max_lat = f64::NEG_INFINITY;
    let mut min_lng = f64::INFINITY;
    let mut max_lng = f64::NEG_INFINITY;
    let mut min_ele = f64::INFINITY;
    let mut max_ele = f64::NEG_INFINITY;
    let mut has_elevation = false;
    let mut gain_m = 0.0_f64;
    let mut loss_m = 0.0_f64;

    for seg in &segments {
        let mut prev_pt: Option<RawPoint> = None;
        let mut ele_anchor: Option<f64> = None;
        for &pt in seg {
            if let Some(prev) = prev_pt {
                dist_m += haversine_m(prev.lat, prev.lng, pt.lat, pt.lng);
            }
            prev_pt = Some(pt);

            min_lat = min_lat.min(pt.lat);
            max_lat = max_lat.max(pt.lat);
            min_lng = min_lng.min(pt.lng);
            max_lng = max_lng.max(pt.lng);

            if let Some(ele) = pt.ele_m {
                has_elevation = true;
                min_ele = min_ele.min(ele);
                max_ele = max_ele.max(ele);
                match ele_anchor {
                    None => ele_anchor = Some(ele),
                    Some(anchor) => {
                        let delta = ele - anchor;
                        if delta >= ELEVATION_DEADBAND_M {
                            gain_m += delta;
                            ele_anchor = Some(ele);
                        } else if delta <= -ELEVATION_DEADBAND_M {
                            loss_m += -delta;
                            ele_anchor = Some(ele);
                        }
                    }
                }
            }

            cumulative.push(TrackPoint {
                lat: round6(pt.lat),
                lng: round6(pt.lng),
                ele_m: pt.ele_m.map(round1),
                dist_m: round1(dist_m),
            });
        }
    }

    let first = cumulative[0];
    let last = *cumulative.last().expect("at least 2 points");
    let start_to_end = haversine_m(first.lat, first.lng, last.lat, last.lng);
    let is_loop = dist_m >= MIN_LOOP_LENGTH_M && start_to_end <= LOOP_DISTANCE_THRESHOLD_M;

    let preview_coords = build_preview_coords(&cumulative, MAX_PREVIEW_POINTS);

    let fallback_from_filename = filename_hint
        .map(sanitize_gpx_filename)
        .map(|f| f.trim_end_matches(".gpx").replace(['_', '-'], " "))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let resolved_name = name_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or(embedded_name)
        .or(fallback_from_filename)
        .unwrap_or_else(|| "GPX Track".into());

    let name = TrackName::parse(truncate_chars(&resolved_name, MAX_TRACK_NAME_LEN))?;
    let filename = sanitize_gpx_filename(filename_hint.unwrap_or(name.as_str()));

    let preview = GpxPreview {
        name: name.as_str().to_string(),
        filename,
        distance_m: round1(dist_m),
        elevation_gain_m: has_elevation.then(|| round1(gain_m)),
        elevation_loss_m: has_elevation.then(|| round1(loss_m)),
        min_ele_m: has_elevation.then(|| round1(min_ele)),
        max_ele_m: has_elevation.then(|| round1(max_ele)),
        start_lat: first.lat,
        start_lng: first.lng,
        end_lat: last.lat,
        end_lng: last.lng,
        bbox: TrackBBox {
            min_lat: round6(min_lat),
            max_lat: round6(max_lat),
            min_lng: round6(min_lng),
            max_lng: round6(max_lng),
        },
        is_loop,
        point_count: u32::try_from(total_points).unwrap_or(u32::MAX),
        preview_coords,
        waypoints,
    };

    Ok((preview, cumulative))
}

pub fn sanitize_gpx_filename(raw: &str) -> String {
    let base = raw.rsplit(['/', '\\']).next().unwrap_or("").trim();
    let stem = base
        .strip_suffix(".gpx")
        .or_else(|| base.strip_suffix(".GPX"))
        .unwrap_or(base);
    let mut clean = String::with_capacity(stem.len().min(116));
    let mut prev_underscore = false;
    for ch in stem.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '.' {
            clean.push(ch);
            prev_underscore = false;
        } else if !prev_underscore && !clean.is_empty() {
            clean.push('_');
            prev_underscore = true;
        }
        if clean.len() >= 112 {
            break;
        }
    }
    let clean = clean.trim_matches(|c| c == '_' || c == '.');
    if clean.is_empty() {
        "track.gpx".into()
    } else {
        format!("{clean}.gpx")
    }
}

pub fn compress_gpx(raw_bytes: &[u8]) -> Result<Vec<u8>, DomainError> {
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder
        .write_all(raw_bytes)
        .map_err(|e| DomainError::Validation(format!("failed to compress GPX: {e}")))?;
    encoder
        .finish()
        .map_err(|e| DomainError::Validation(format!("failed to finish GPX compression: {e}")))
}

pub fn decompress_gpx(compressed: &[u8]) -> Result<Vec<u8>, DomainError> {
    let mut decoder = GzDecoder::new(compressed);
    let mut out = Vec::new();
    decoder
        .by_ref()
        .take((MAX_GPX_BYTES + 1) as u64)
        .read_to_end(&mut out)
        .map_err(|e| DomainError::Validation(format!("corrupt stored GPX payload: {e}")))?;
    if out.len() > MAX_GPX_BYTES {
        return Err(DomainError::Validation(
            "decompressed GPX exceeds size limit".into(),
        ));
    }
    Ok(out)
}

fn parse_point_node(node: roxmltree::Node<'_, '_>) -> Result<RawPoint, DomainError> {
    let lat: f64 = node
        .attribute("lat")
        .ok_or_else(|| DomainError::Validation("GPX point missing lat attribute".into()))?
        .trim()
        .parse()
        .map_err(|_| DomainError::Validation("GPX point has invalid lat".into()))?;
    let lng: f64 = node
        .attribute("lon")
        .ok_or_else(|| DomainError::Validation("GPX point missing lon attribute".into()))?
        .trim()
        .parse()
        .map_err(|_| DomainError::Validation("GPX point has invalid lon".into()))?;
    let coords = Coordinates::new(lat, lng)?;

    let ele_m = child_text(node, "ele")
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|e| e.is_finite() && (-500.0..=9_500.0).contains(e));

    Ok(RawPoint {
        lat: coords.lat,
        lng: coords.lng,
        ele_m,
    })
}

fn child_text(node: roxmltree::Node<'_, '_>, tag: &str) -> Option<String> {
    node.children()
        .find(|n| n.is_element() && n.tag_name().name() == tag)
        .and_then(|n| n.text())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

pub fn haversine_m(lat1: f64, lng1: f64, lat2: f64, lng2: f64) -> f64 {
    let dlat = (lat2 - lat1).to_radians();
    let dlng = (lng2 - lng1).to_radians();
    let rlat1 = lat1.to_radians();
    let rlat2 = lat2.to_radians();
    let a = (dlat / 2.0).sin().powi(2) + rlat1.cos() * rlat2.cos() * (dlng / 2.0).sin().powi(2);
    2.0 * EARTH_RADIUS_M * a.sqrt().min(1.0).asin()
}

fn build_preview_coords(points: &[TrackPoint], max_points: usize) -> Vec<[f64; 2]> {
    let raw: Vec<[f64; 2]> = points
        .iter()
        .map(|p| [round5(p.lng), round5(p.lat)])
        .collect();
    if raw.len() <= max_points {
        return raw;
    }

    // Binary search a Douglas-Peucker epsilon that keeps point count <= max_points.
    let mut lo = 0.0_f64;
    let mut hi = 0.05_f64;
    let mut best = uniform_sample_coords(&raw, max_points);
    for _ in 0..14 {
        let mid = (lo + hi) * 0.5;
        let simplified = douglas_peucker(&raw, mid);
        if simplified.len() <= max_points {
            best = simplified;
            hi = mid;
        } else {
            lo = mid;
        }
    }
    if best.len() > max_points {
        uniform_sample_coords(&best, max_points)
    } else {
        best
    }
}

fn douglas_peucker(pts: &[[f64; 2]], epsilon: f64) -> Vec<[f64; 2]> {
    if pts.len() <= 2 {
        return pts.to_vec();
    }
    let mut keep = vec![false; pts.len()];
    keep[0] = true;
    keep[pts.len() - 1] = true;
    let mut stack = vec![(0usize, pts.len() - 1)];

    while let Some((start, end)) = stack.pop() {
        if end <= start + 1 {
            continue;
        }
        let a = pts[start];
        let b = pts[end];
        let mut max_dist = 0.0_f64;
        let mut split = start;
        for (i, &p) in pts.iter().enumerate().take(end).skip(start + 1) {
            let d = perpendicular_dist_deg(p, a, b);
            if d > max_dist {
                max_dist = d;
                split = i;
            }
        }
        if max_dist > epsilon {
            keep[split] = true;
            stack.push((start, split));
            stack.push((split, end));
        }
    }

    pts.iter()
        .enumerate()
        .filter_map(|(i, &p)| keep[i].then_some(p))
        .collect()
}

fn perpendicular_dist_deg(p: [f64; 2], a: [f64; 2], b: [f64; 2]) -> f64 {
    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    let len_sq = dx * dx + dy * dy;
    if len_sq <= f64::EPSILON {
        return ((p[0] - a[0]).powi(2) + (p[1] - a[1]).powi(2)).sqrt();
    }
    let t = (((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len_sq).clamp(0.0, 1.0);
    let proj_x = a[0] + t * dx;
    let proj_y = a[1] + t * dy;
    ((p[0] - proj_x).powi(2) + (p[1] - proj_y).powi(2)).sqrt()
}

fn uniform_sample_coords(pts: &[[f64; 2]], max_points: usize) -> Vec<[f64; 2]> {
    if pts.len() <= max_points || max_points < 2 {
        return pts.to_vec();
    }
    let last = pts.len() - 1;
    (0..max_points)
        .map(|i| {
            let idx = (i * last) / (max_points - 1);
            pts[idx]
        })
        .collect()
}

fn sample_detail_points(points: &[TrackPoint], max_points: usize) -> Vec<TrackPoint> {
    if points.len() <= max_points || max_points < 2 {
        return points.to_vec();
    }
    let last = points.len() - 1;
    let mut indices = Vec::with_capacity(max_points);
    for i in 0..max_points {
        indices.push((i * last) / (max_points - 1));
    }
    indices.sort_unstable();
    indices.dedup();
    indices.into_iter().map(|i| points[i]).collect()
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    s.chars().take(max_chars).collect()
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn round5(v: f64) -> f64 {
    (v * 100_000.0).round() / 100_000.0
}

fn round6(v: f64) -> f64 {
    (v * 1_000_000.0).round() / 1_000_000.0
}

#[cfg(test)]
mod tests {
    use super::{
        MAX_DETAIL_POINTS, MAX_GPX_BYTES, MAX_PREVIEW_POINTS, compress_gpx, decompress_gpx,
        parse_gpx, sanitize_gpx_filename,
    };

    #[test]
    fn parses_trk_with_multi_segments_and_waypoints() {
        let gpx = r#"<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Wikiloc">
  <wpt lat="42.2400" lon="1.7030">
    <ele>1650</ele>
    <name>Mirador Parking</name>
    <desc>Free gravel lot</desc>
  </wpt>
  <wpt lat="42.2440" lon="1.7050">
    <ele>2506</ele>
    <name>Pollego Superior</name>
  </wpt>
  <trk>
    <name>Pedraforca Circular</name>
    <trkseg>
      <trkpt lat="42.2400" lon="1.7030"><ele>1650</ele></trkpt>
      <trkpt lat="42.2420" lon="1.7040"><ele>1950</ele></trkpt>
      <trkpt lat="42.2440" lon="1.7050"><ele>2250</ele></trkpt>
    </trkseg>
    <trkseg>
      <trkpt lat="42.2440" lon="1.7050"><ele>2250</ele></trkpt>
      <trkpt lat="42.2410" lon="1.7035"><ele>1900</ele></trkpt>
      <trkpt lat="42.2401" lon="1.7031"><ele>1650</ele></trkpt>
    </trkseg>
  </trk>
</gpx>"#;

        let parsed = parse_gpx(gpx.as_bytes(), None, Some("pedraforca.gpx")).unwrap();
        assert_eq!(parsed.name.as_str(), "Pedraforca Circular");
        assert_eq!(parsed.filename, "pedraforca.gpx");
        assert_eq!(parsed.point_count, 6);
        assert!(parsed.distance_m > 800.0 && parsed.distance_m < 1_200.0);
        assert_eq!(parsed.elevation_gain_m, Some(600.0));
        assert_eq!(parsed.elevation_loss_m, Some(600.0));
        assert_eq!(parsed.min_ele_m, Some(1650.0));
        assert_eq!(parsed.max_ele_m, Some(2250.0));
        assert!(parsed.is_loop);
        assert_eq!(parsed.waypoints.len(), 2);
        assert_eq!(parsed.waypoints[0].name, "Mirador Parking");
        assert_eq!(parsed.waypoints[0].desc.as_deref(), Some("Free gravel lot"));
        assert_eq!(decompress_gpx(&parsed.gpx_gzip).unwrap(), gpx.as_bytes());
    }

    #[test]
    fn elevation_deadband_filters_gps_jitter() {
        let mut pts = String::new();
        for i in 0..40 {
            let lat = 42.10 + f64::from(i) * 0.0005;
            let jitter = if i % 2 == 0 { 100.0 } else { 101.8 };
            pts.push_str(&format!(
                "<trkpt lat=\"{lat:.5}\" lon=\"2.7500\"><ele>{jitter:.1}</ele></trkpt>\n"
            ));
        }
        let flat_gpx = format!("<gpx version=\"1.1\"><trk><trkseg>{pts}</trkseg></trk></gpx>");
        let flat = parse_gpx(flat_gpx.as_bytes(), Some("Flat jitter"), None).unwrap();
        assert_eq!(flat.elevation_gain_m, Some(0.0));
        assert_eq!(flat.elevation_loss_m, Some(0.0));
        assert!(!flat.is_loop);

        let climb_gpx = r#"<gpx version="1.1"><trk><trkseg>
            <trkpt lat="42.100" lon="2.750"><ele>500</ele></trkpt>
            <trkpt lat="42.105" lon="2.750"><ele>650</ele></trkpt>
            <trkpt lat="42.110" lon="2.750"><ele>800</ele></trkpt>
            <trkpt lat="42.115" lon="2.750"><ele>650</ele></trkpt>
        </trkseg></trk></gpx>"#;
        let climb = parse_gpx(climb_gpx.as_bytes(), None, Some("climb.gpx")).unwrap();
        assert_eq!(climb.elevation_gain_m, Some(300.0));
        assert_eq!(climb.elevation_loss_m, Some(150.0));
    }

    #[test]
    fn parses_rte_and_elevationless_gpx() {
        let gpx = r#"<gpx version="1.1">
            <rte>
                <name>GR-92 Coastal</name>
                <rtept lat="41.7000" lon="2.8500"/>
                <rtept lat="41.7100" lon="2.8600"/>
                <rtept lat="41.7200" lon="2.8700"/>
            </rte>
        </gpx>"#;
        let parsed = parse_gpx(gpx.as_bytes(), None, None).unwrap();
        assert_eq!(parsed.name.as_str(), "GR-92 Coastal");
        assert_eq!(parsed.elevation_gain_m, None);
        assert_eq!(parsed.min_ele_m, None);
        assert!(parsed.distance_m > 2_500.0);
        assert_eq!(parsed.filename, "GR-92_Coastal.gpx");
    }

    #[test]
    fn rejects_empty_invalid_coords_dtd_and_oversized() {
        assert!(parse_gpx(b"", None, None).is_err());
        assert!(
            parse_gpx(
                b"<gpx><trk><trkseg><trkpt lat=\"42.0\" lon=\"2.0\"/></trkseg></trk></gpx>",
                None,
                None
            )
            .is_err()
        );
        assert!(parse_gpx(b"<gpx><trk><trkseg><trkpt lat=\"99.0\" lon=\"2.0\"/><trkpt lat=\"42.0\" lon=\"2.0\"/></trkseg></trk></gpx>", None, None).is_err());
        let dtd = b"<!DOCTYPE foo [<!ENTITY x \"boom\">]><gpx><trk><trkseg><trkpt lat=\"42.0\" lon=\"2.0\"/><trkpt lat=\"42.1\" lon=\"2.1\"/></trkseg></trk></gpx>";
        assert!(parse_gpx(dtd, None, None).is_err());
        let huge = vec![b'a'; MAX_GPX_BYTES + 1];
        assert!(parse_gpx(&huge, None, None).is_err());
    }

    #[test]
    fn sanitizes_filename_for_content_disposition() {
        assert_eq!(
            sanitize_gpx_filename("../../My Trail \"2026\";\r\n.gpx"),
            "My_Trail_2026.gpx"
        );
        assert_eq!(sanitize_gpx_filename("///"), "track.gpx");
    }

    #[test]
    fn simplifies_large_tracks_and_guards_decompression() {
        let mut xml = String::from(r#"<gpx version="1.1"><trk><name>Long Ridge</name><trkseg>"#);
        for i in 0..1_200 {
            let lat = 42.10 + (i as f64) * 0.0001;
            let lng = 1.70 + ((i as f64) * 0.05).sin() * 0.002;
            let ele = 1000.0 + ((i % 100) as f64) * 5.0;
            xml.push_str(&format!(
                "<trkpt lat=\"{lat:.6}\" lon=\"{lng:.6}\"><ele>{ele:.1}</ele></trkpt>"
            ));
        }
        xml.push_str("</trkseg></trk></gpx>");

        let parsed = parse_gpx(xml.as_bytes(), None, Some("long.gpx")).unwrap();
        assert_eq!(parsed.point_count, 1_200);
        assert!(parsed.preview_coords.len() <= MAX_PREVIEW_POINTS);
        assert!(parsed.preview_coords.len() >= 2);
        assert_eq!(parsed.detail_points.len(), MAX_DETAIL_POINTS);

        assert!(decompress_gpx(b"not-valid-gzip").is_err());

        // Highly compressible bomb exceeding MAX_GPX_BYTES must be rejected.
        let bomb = compress_gpx(&vec![b'0'; MAX_GPX_BYTES + 1024]).unwrap();
        assert!(bomb.len() < 64 * 1024);
        assert!(decompress_gpx(&bomb).is_err());
    }
}
