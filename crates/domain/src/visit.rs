use serde::{Deserialize, Serialize};
use time::{Date, OffsetDateTime};
use utoipa::ToSchema;

use crate::{DomainError, PatchField, SpotId, TrackId, VisitId};

pub const MAX_VISIT_NOTES_LEN: usize = 20_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VisitDate(Date);

impl VisitDate {
    pub fn parse(raw: &str) -> Result<Self, DomainError> {
        let trimmed = raw.trim();
        let fmt = time::format_description::well_known::Iso8601::DATE;
        // Strict YYYY-MM-DD check (Iso8601::DATE also accepts ordinal/week forms otherwise).
        if trimmed.len() != 10 || trimmed.as_bytes()[4] != b'-' || trimmed.as_bytes()[7] != b'-' {
            return Err(DomainError::Validation(format!(
                "visited_on must be YYYY-MM-DD, got '{trimmed}'"
            )));
        }
        let date = Date::parse(trimmed, &fmt)
            .map_err(|_| DomainError::Validation(format!("invalid calendar date '{trimmed}'")))?;
        Ok(Self(date))
    }

    pub fn format_iso(&self) -> String {
        format!(
            "{:04}-{:02}-{:02}",
            self.0.year(),
            u8::from(self.0.month()),
            self.0.day()
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rating(u8);

impl Rating {
    pub fn new(value: u8) -> Result<Self, DomainError> {
        if !(1..=5).contains(&value) {
            return Err(DomainError::Validation(format!(
                "rating must be between 1 and 5, got {value}"
            )));
        }
        Ok(Self(value))
    }

    pub fn get(&self) -> u8 {
        self.0
    }
}

pub fn normalize_visit_notes(raw: String) -> Result<String, DomainError> {
    let trimmed = raw.trim().to_string();
    if trimmed.chars().count() > MAX_VISIT_NOTES_LEN {
        return Err(DomainError::Validation(format!(
            "visit notes must be at most {MAX_VISIT_NOTES_LEN} characters"
        )));
    }
    Ok(trimmed)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct Visit {
    pub id: VisitId,
    pub spot_id: SpotId,
    pub track_id: Option<TrackId>,
    /// Optional calendar date `YYYY-MM-DD`.
    pub visited_on: Option<String>,
    #[schema(minimum = 1, maximum = 5)]
    pub rating: Option<u8>,
    pub notes: String,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
    #[serde(with = "time::serde::rfc3339")]
    pub updated_at: OffsetDateTime,
}

#[derive(Debug, Clone)]
pub struct CreateVisitInput {
    pub visited_on: Option<VisitDate>,
    pub track_id: Option<TrackId>,
    pub rating: Option<Rating>,
    pub notes: String,
}

#[derive(Debug, Clone, Default)]
pub struct UpdateVisitInput {
    pub visited_on: PatchField<VisitDate>,
    pub track_id: PatchField<TrackId>,
    pub rating: PatchField<Rating>,
    pub notes: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::{Rating, VisitDate};

    #[test]
    fn visit_date_rejects_impossible_calendar_dates() {
        assert!(VisitDate::parse("2026-02-31").is_err());
        assert!(VisitDate::parse("2026-13-01").is_err());
        assert!(VisitDate::parse("20260201").is_err());
        assert_eq!(
            VisitDate::parse("2026-10-14").unwrap().format_iso(),
            "2026-10-14"
        );
    }

    #[test]
    fn visit_rating_bounds() {
        assert!(Rating::new(0).is_err());
        assert!(Rating::new(6).is_err());
        assert_eq!(Rating::new(1).unwrap().get(), 1);
        assert_eq!(Rating::new(5).unwrap().get(), 5);
    }
}
