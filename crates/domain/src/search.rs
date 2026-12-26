pub const MAX_SEARCH_QUERY_LEN: usize = 200;

/// Converts raw user search input into a safe SQLite FTS5 `MATCH` expression.
/// Hyphens, quotes, operators (`OR`, `NOT`, `*`, `:`), and punctuation never trigger FTS5 syntax errors.
pub fn build_fts_query(raw: &str) -> Option<String> {
    let capped: String = raw.chars().take(MAX_SEARCH_QUERY_LEN).collect();
    let tokens: Vec<String> = capped
        .split(|c: char| !c.is_alphanumeric())
        .filter(|tok| !tok.is_empty())
        .take(24)
        .map(|tok| format!("\"{}\"*", tok.replace('"', "")))
        .collect();

    if tokens.is_empty() {
        None
    } else {
        Some(tokens.join(" "))
    }
}

#[cfg(test)]
mod tests {
    use super::build_fts_query;

    #[test]
    fn fts_query_sanitizes_hyphens_quotes_and_operators() {
        assert_eq!(
            build_fts_query("GR-11 \"Mont-Blanc\" OR *"),
            Some("\"GR\"* \"11\"* \"Mont\"* \"Blanc\"* \"OR\"*".into())
        );
        assert_eq!(build_fts_query("   --- \"\"  "), None);
    }
}
