use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use utoipa::ToSchema;

use crate::{DomainError, ListId};

pub const MAX_LIST_NAME_LEN: usize = 80;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ListName {
    display: String,
    norm: String,
}

impl ListName {
    pub fn parse(raw: impl Into<String>) -> Result<Self, DomainError> {
        let display = raw.into().trim().to_string();
        if display.is_empty() {
            return Err(DomainError::Validation("list name cannot be empty".into()));
        }
        if display.chars().count() > MAX_LIST_NAME_LEN {
            return Err(DomainError::Validation(format!(
                "list name must be at most {MAX_LIST_NAME_LEN} characters"
            )));
        }
        let norm = display.to_lowercase();
        Ok(Self { display, norm })
    }

    pub fn display(&self) -> &str {
        &self.display
    }

    pub fn norm(&self) -> &str {
        &self.norm
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct List {
    pub id: ListId,
    pub name: String,
    pub spot_count: u32,
    #[serde(with = "time::serde::rfc3339")]
    pub created_at: OffsetDateTime,
    #[serde(with = "time::serde::rfc3339")]
    pub updated_at: OffsetDateTime,
}

#[cfg(test)]
mod tests {
    use super::ListName;

    #[test]
    fn list_name_normalizes_unicode_case() {
        let a = ListName::parse("  Aragón  ").unwrap();
        let b = ListName::parse("ARAGÓN").unwrap();
        assert_eq!(a.norm(), b.norm());
        assert_eq!(a.display(), "Aragón");
        assert!(ListName::parse("   ").is_err());
    }
}
