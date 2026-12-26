use serde::{Deserialize, Deserializer, Serialize};

/// Tri-state field for PATCH payloads so omitted fields stay untouched while explicit `null` clears nullable columns.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub enum PatchField<T> {
    #[default]
    Missing,
    Null,
    Value(T),
}

impl<T> PatchField<T> {
    pub fn is_missing(&self) -> bool {
        matches!(self, Self::Missing)
    }
}

impl<'de, T> Deserialize<'de> for PatchField<T>
where
    T: Deserialize<'de>,
{
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        Option::<T>::deserialize(deserializer).map(|opt| match opt {
            Some(v) => PatchField::Value(v),
            None => PatchField::Null,
        })
    }
}

impl<T> Serialize for PatchField<T>
where
    T: Serialize,
{
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        match self {
            PatchField::Missing | PatchField::Null => serializer.serialize_none(),
            PatchField::Value(v) => v.serialize(serializer),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::PatchField;
    use serde::Deserialize;

    #[derive(Deserialize, PartialEq, Debug)]
    struct Payload {
        #[serde(default)]
        summary: PatchField<String>,
    }

    #[test]
    fn patch_field_distinguishes_missing_null_and_value() {
        let missing: Payload = serde_json::from_str("{}").unwrap();
        assert_eq!(missing.summary, PatchField::Missing);

        let null: Payload = serde_json::from_str(r#"{"summary": null}"#).unwrap();
        assert_eq!(null.summary, PatchField::Null);

        let value: Payload = serde_json::from_str(r#"{"summary": "alpine ridge"}"#).unwrap();
        assert_eq!(value.summary, PatchField::Value("alpine ridge".to_string()));
    }
}
