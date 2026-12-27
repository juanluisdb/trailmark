use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use utoipa::ToSchema;

use crate::{BBox, DomainError, ListId, PatchField, SpotId, SpotLink, SpotTrack, Visit};

pub const MAX_TITLE_LEN: usize = 200;
pub const MAX_LOCATION_LABEL_LEN: usize = 200;
pub const MAX_SUMMARY_LEN: usize = 4_000;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct Coordinates {
    pub lat: f64,
    pub lng: f64,
}

impl Coordinates {
    pub fn new(lat: f64, lng: f64) -> Result<Self, DomainError> {
        if !lat.is_finite() || !(-90.0..=90.0).contains(&lat) {
            return Err(DomainError::Validation(format!(
                "latitude must be between -90 and 90, got {lat}"
            )));
        }
        if !lng.is_finite() || !(-180.0..=180.0).contains(&lng) {
            return Err(DomainError::Validation(format!(
                "longitude must be between -180 and 180, got {lng}"
            )));
        }
        Ok(Self { lat, lng })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(transparent)]
pub struct SpotTitle(String);

impl SpotTitle {
    pub fn parse(raw: impl Into<String>) -> Result<Self, DomainError> {
        let trimmed = raw.into().trim().to_string();
        if trimmed.is_empty() {
            return Err(DomainError::Validation("title cannot be empty".into()));
        }
        if trimmed.chars().count() > MAX_TITLE_LEN {
            return Err(DomainError::Validation(format!(
                "title must be at most {MAX_TITLE_LEN} characters"
            )));
        }
        Ok(Self(trimmed))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

pub fn normalize_location_label(raw: Option<String>) -> Result<Option<String>, DomainError> {
    let Some(s) = raw else {
        return Ok(None);
    };
    let trimmed = s.trim().to_string();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.chars().count() > MAX_LOCATION_LABEL_LEN {
        return Err(DomainError::Validation(format!(
            "location_label must be at most {MAX_LOCATION_LABEL_LEN} characters"
        )));
    }
    Ok(Some(trimmed))
}

pub fn normalize_summary(raw: Option<String>) -> Result<Option<String>, DomainError> {
    let Some(s) = raw else {
        return Ok(None);
    };
    let trimmed = s.trim().to_string();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.chars().count() > MAX_SUMMARY_LEN {
        return Err(DomainError::Validation(format!(
            "summary must be at most {MAX_SUMMARY_LEN} characters"
        )));
    }
    Ok(Some(trimmed))
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum SpotStatus {
    #[default]
    WantToGo,
    Done,
    Archived,
}

impl SpotStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::WantToGo => "want_to_go",
            Self::Done => "done",
            Self::Archived => "archived",
        }
    }

    pub fn parse(raw: &str) -> Result<Self, DomainError> {
        match raw {
            "want_to_go" => Ok(Self::WantToGo),
            "done" => Ok(Self::Done),
            "archived" => Ok(Self::Archived),
            other => Err(DomainError::Validation(format!(
                "invalid status '{other}', expected want_to_go | done | archived"
            ))),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct Spot {
    pub id: SpotId,
    pub title: String,
    pub location_label: Option<String>,
    pub lat: f64,
    pub lng: f64,
    pub status: SpotStatus,
    pub summary: Option<String>,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
    #[serde(with = "time::serde::rfc3339")]
    pub updated_at: OffsetDateTime,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct SpotSummary {
    pub id: SpotId,
    pub title: String,
    pub location_label: Option<String>,
    pub lat: f64,
    pub lng: f64,
    pub status: SpotStatus,
    pub summary: Option<String>,
    pub list_ids: Vec<ListId>,
    pub visit_count: u32,
    #[schema(minimum = 1, maximum = 5)]
    pub last_rating: Option<u8>,
    pub track_count: u32,
    pub primary_distance_m: Option<f64>,
    pub primary_elevation_gain_m: Option<f64>,
    pub primary_is_loop: Option<bool>,
    pub primary_preview_coords: Option<Vec<[f64; 2]>>,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
    #[serde(with = "time::serde::rfc3339")]
    pub updated_at: OffsetDateTime,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct SpotDetail {
    #[serde(flatten)]
    pub spot: Spot,
    pub list_ids: Vec<ListId>,
    pub links: Vec<SpotLink>,
    pub visits: Vec<Visit>,
    pub tracks: Vec<SpotTrack>,
}

#[derive(Debug, Clone)]
pub struct CreateSpotInput {
    pub title: SpotTitle,
    pub location_label: Option<String>,
    pub coords: Coordinates,
    pub status: SpotStatus,
    pub summary: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct UpdateSpotInput {
    pub title: Option<SpotTitle>,
    pub location_label: PatchField<String>,
    pub coords: Option<Coordinates>,
    pub status: Option<SpotStatus>,
    pub summary: PatchField<String>,
}

#[derive(Debug, Clone, Default)]
pub struct ListSpotsFilter {
    pub bbox: Option<BBox>,
    pub status: Option<SpotStatus>,
    pub list_id: Option<ListId>,
    pub query: Option<String>,
    pub limit: u32,
    pub cursor: Option<SpotId>,
}

impl ListSpotsFilter {
    pub const DEFAULT_LIMIT: u32 = 500;
    pub const MAX_LIMIT: u32 = 2_000;

    pub fn normalized_limit(requested: Option<u32>) -> u32 {
        match requested {
            None | Some(0) => Self::DEFAULT_LIMIT,
            Some(n) => n.min(Self::MAX_LIMIT),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{Coordinates, SpotStatus, SpotTitle};

    #[test]
    fn spot_rejects_out_of_range_coords() {
        assert!(Coordinates::new(91.0, 0.0).is_err());
        assert!(Coordinates::new(-90.1, 0.0).is_err());
        assert!(Coordinates::new(42.5, 180.5).is_err());
        assert!(Coordinates::new(f64::NAN, 0.0).is_err());
        assert_eq!(
            Coordinates::new(42.651, 0.123).unwrap(),
            Coordinates {
                lat: 42.651,
                lng: 0.123
            }
        );
    }

    #[test]
    fn spot_title_trims_and_rejects_blank() {
        assert!(SpotTitle::parse("   ").is_err());
        assert_eq!(
            SpotTitle::parse("  Monte Perdido  ").unwrap().as_str(),
            "Monte Perdido"
        );
    }

    #[test]
    fn spot_status_roundtrip() {
        for status in [SpotStatus::WantToGo, SpotStatus::Done, SpotStatus::Archived] {
            assert_eq!(SpotStatus::parse(status.as_str()).unwrap(), status);
        }
        assert!(SpotStatus::parse("visited").is_err());
    }
}
