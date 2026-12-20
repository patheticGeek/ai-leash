//! YAML frontmatter, as skills (`SKILL.md`, agentskills.io) and agent
//! profiles (`.agents/agents/<name>.md`) carry it: a `---` line, YAML, a
//! `---` line, then the Markdown body.

use serde::de::DeserializeOwned;

/// Splits `content` into its frontmatter's YAML and the body after it.
/// `None` when the file doesn't start with a `---` line or never closes it.
pub fn split(content: &str) -> Option<(&str, &str)> {
    let content = content.strip_prefix('\u{feff}').unwrap_or(content);
    let rest = content
        .strip_prefix("---\n")
        .or_else(|| content.strip_prefix("---\r\n"))?;
    // The closing line may also be the file's last.
    let (yaml, body) = if let Some(body) = rest.strip_prefix("---") {
        ("", body)
    } else {
        let end = rest.find("\n---")?;
        (&rest[..end + 1], &rest[end + 4..])
    };
    // The rest of the closing `---` line, then the body.
    let body = match body.find('\n') {
        Some(i) if body[..i].trim().is_empty() => &body[i + 1..],
        None if body.trim().is_empty() => "",
        _ => return None,
    };
    Some((yaml, body.trim_start_matches(['\n', '\r'])))
}

/// The frontmatter as `T` and the body, or `None` when there is no
/// frontmatter or its YAML doesn't parse as `T`.
pub fn parse<T: DeserializeOwned>(content: &str) -> Option<(T, &str)> {
    let (yaml, body) = split(content)?;
    let value = if yaml.trim().is_empty() {
        serde_saphyr::from_str("{}").ok()?
    } else {
        serde_saphyr::from_str(yaml).ok()?
    };
    Some((value, body))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Deserialize, Debug)]
    struct Fm {
        name: Option<String>,
        description: Option<String>,
    }

    #[test]
    fn splits_yaml_from_the_body() {
        let (fm, body) = parse::<Fm>("---\nname: a\ndescription: b\n---\n\nBody\n").unwrap();
        assert_eq!(fm.name.as_deref(), Some("a"));
        assert_eq!(fm.description.as_deref(), Some("b"));
        assert_eq!(body, "Body\n");
    }

    #[test]
    fn reads_multi_line_descriptions() {
        let (fm, _) = parse::<Fm>("---\nname: a\ndescription: >\n  one\n  two\n---\n").unwrap();
        assert_eq!(fm.description.as_deref(), Some("one two\n"));
    }

    #[test]
    fn handles_crlf_and_an_empty_frontmatter() {
        let (fm, body) = parse::<Fm>("---\r\nname: a\r\n---\r\nBody").unwrap();
        assert_eq!(fm.name.as_deref(), Some("a"));
        assert_eq!(body, "Body");
        let (fm, body) = parse::<Fm>("---\n---\nBody").unwrap();
        assert!(fm.name.is_none());
        assert_eq!(body, "Body");
    }

    #[test]
    fn no_frontmatter_or_bad_yaml_is_none() {
        assert!(parse::<Fm>("# Title\n").is_none());
        assert!(parse::<Fm>("---\nname: a\n").is_none());
        assert!(parse::<Fm>("---\nname: [unclosed\n---\n").is_none());
        assert!(split("---\nname: a\n---trailing\n").is_none());
    }
}
