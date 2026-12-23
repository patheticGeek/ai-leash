//! A project's icon: the image its own folder uses as one (a favicon, an app
//! icon, a logo), shown for the project in the nav panel. Looked for when a
//! project is opened for the first time (`commands::set_project_root`), and
//! again for every project once per start (`refresh_all`, in the background
//! from `lib.rs`'s setup), which picks up an icon added, replaced by one
//! earlier in the lookup order, or removed since. The result,
//! a path relative to the project root, is kept on the project's row
//! (`projects.icon_path`, `db::set_project_icon`). See
//! `docs/features/ui-shell.md`, "Project icons".

use crate::app_context::AppContext;
use crate::db;
use base64::Engine;
use regex::Regex;
use std::path::{Component, Path};
use std::sync::LazyLock;

/// Where projects commonly keep their icon, most likely first. The first
/// one that is a file wins.
const ICON_CANDIDATES: &[&str] = &[
    "favicon.svg",
    "favicon.ico",
    "favicon.png",
    "public/favicon.svg",
    "public/favicon.ico",
    "public/favicon.png",
    "app/favicon.ico",
    "app/favicon.png",
    "app/icon.svg",
    "app/icon.png",
    "app/icon.ico",
    "src/favicon.ico",
    "src/favicon.svg",
    "src/app/favicon.ico",
    "src/app/icon.svg",
    "src/app/icon.png",
    "assets/icon.svg",
    "assets/icon.png",
    "assets/logo.svg",
    "assets/logo.png",
    ".idea/icon.svg",
];

/// Files that may name the icon in a `<link rel="icon" href="…">` tag, or in
/// route metadata as `{ rel: "icon", href: "…" }`, looked in when none of
/// `ICON_CANDIDATES` exists.
const ICON_SOURCE_FILES: &[&str] = &[
    "index.html",
    "public/index.html",
    "app/routes/__root.tsx",
    "src/routes/__root.tsx",
    "app/root.tsx",
    "src/root.tsx",
    "src/index.html",
];

/// The image formats an icon can be in, with the type its data URL gets.
const IMAGE_TYPES: &[(&str, &str)] = &[
    ("svg", "image/svg+xml"),
    ("ico", "image/x-icon"),
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("webp", "image/webp"),
    ("gif", "image/gif"),
];

/// A `<link …>` tag, or a `{ … }` object with no nested braces.
static ICON_DECLARATION: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?is)<link\b[^>]*>|\{[^{}]*\}").unwrap());
static REL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)\brel\s*[=:]\s*["']([^"']*)["']"#).unwrap());
static HREF: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)\bhref\s*[=:]\s*["']([^"']*)["']"#).unwrap());

/// Looks for every project's icon again and records what it finds, then
/// tells the frontend (`projects://changed`) when any changed, so the nav
/// panel refetches the list. Each project is a few file checks and at most
/// a few small reads; run off the main thread.
pub fn refresh_all(ctx: &AppContext) {
    let db = ctx.db();
    let mut changed = false;
    for (root, before) in db::project_icons(db) {
        let found = find_project_icon(Path::new(&root));
        changed |= found != before;
        db::set_project_icon(db, &root, found.as_deref());
    }
    if changed {
        let _ = ctx.emit("projects://changed", ());
    }
}

/// The icon of the project at `root`, relative to it, or `None` when it has
/// none we can find.
pub fn find_project_icon(root: &Path) -> Option<String> {
    let known = ICON_CANDIDATES
        .iter()
        .find(|c| root.join(c).is_file())
        .map(|c| c.to_string());
    known.or_else(|| {
        ICON_SOURCE_FILES.iter().find_map(|file| {
            let text = std::fs::read_to_string(root.join(file)).ok()?;
            icon_hrefs(&text)
                .into_iter()
                .find_map(|href| resolve_href(root, &href))
        })
    })
}

/// The `href` of every icon declaration in `text`, in order: a tag or object
/// whose `rel` has the word `icon` (`icon`, `shortcut icon`).
fn icon_hrefs(text: &str) -> Vec<String> {
    ICON_DECLARATION
        .find_iter(text)
        .filter_map(|m| {
            let decl = m.as_str();
            let rel = REL.captures(decl)?.get(1)?.as_str();
            if !rel
                .split_whitespace()
                .any(|w| w.eq_ignore_ascii_case("icon"))
            {
                return None;
            }
            Some(HREF.captures(decl)?.get(1)?.as_str().to_string())
        })
        .collect()
}

/// An icon `href` as a file in the project, relative to `root`: the path
/// itself (a leading `/` is the site root), then under `public/`, where
/// most web tooling serves `/` from. Remote and inline icons, paths leaving
/// the project and files that aren't images don't count.
fn resolve_href(root: &Path, href: &str) -> Option<String> {
    if href.contains("://") || href.starts_with("//") || href.starts_with("data:") {
        return None;
    }
    let path = href.split(['?', '#']).next()?.trim_start_matches("./");
    let path = path.trim_start_matches('/');
    if path.is_empty()
        || !Path::new(path)
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
        || image_type(path).is_none()
    {
        return None;
    }
    [path.to_string(), format!("public/{path}")]
        .into_iter()
        .find(|p| root.join(p).is_file())
}

fn image_type(path: &str) -> Option<&'static str> {
    let ext = Path::new(path).extension()?.to_str()?.to_ascii_lowercase();
    IMAGE_TYPES
        .iter()
        .find(|(e, _)| *e == ext)
        .map(|(_, mime)| *mime)
}

/// The icon at `icon_path` (relative to `root`) as a `data:` URL the webview
/// can show, or `None` when it can't be read.
pub fn icon_data_url(root: &Path, icon_path: &str) -> Option<String> {
    let mime = image_type(icon_path)?;
    let bytes = std::fs::read(root.join(icon_path)).ok()?;
    let data = base64::engine::general_purpose::STANDARD.encode(bytes);
    Some(format!("data:{mime};base64,{data}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn project(files: &[(&str, &str)]) -> PathBuf {
        let root = crate::test_support::scratch_dir()
            .join(format!("ai-leash-icon-{}", uuid::Uuid::new_v4()));
        for (path, content) in files {
            let file = root.join(path);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, content).unwrap();
        }
        fs::create_dir_all(&root).unwrap();
        root
    }

    #[test]
    fn takes_the_first_known_location() {
        let root = project(&[("assets/logo.png", "x"), ("public/favicon.svg", "x")]);
        assert_eq!(
            find_project_icon(&root).as_deref(),
            Some("public/favicon.svg")
        );
    }

    #[test]
    fn finds_an_icon_linked_from_html_under_public() {
        let root = project(&[
            (
                "index.html",
                r#"<link rel="stylesheet" href="/a.css"><link
                   href="/brand/mark.svg?v=2" rel="shortcut icon">"#,
            ),
            ("public/brand/mark.svg", "x"),
        ]);
        assert_eq!(
            find_project_icon(&root).as_deref(),
            Some("public/brand/mark.svg")
        );
    }

    #[test]
    fn finds_an_icon_in_route_metadata() {
        let root = project(&[
            (
                "src/routes/__root.tsx",
                "links: [{ rel: 'icon', href: '/logo.png' }],",
            ),
            ("logo.png", "x"),
        ]);
        assert_eq!(find_project_icon(&root).as_deref(), Some("logo.png"));
    }

    #[test]
    fn ignores_remote_escaping_and_missing_icons() {
        let root = project(&[(
            "index.html",
            r#"<link rel="icon" href="https://x.dev/i.png">
               <link rel="icon" href="../outside.png">
               <link rel="icon" href="/missing.png">
               <link rel="apple-touch-icon" href="/touch.png">"#,
        )]);
        fs::write(root.join("touch.png"), "x").unwrap();
        assert_eq!(find_project_icon(&root), None);
    }

    #[test]
    fn refresh_tells_the_frontend_only_when_an_icon_changed() {
        let t = crate::app_context::tests::test_context();
        let root = project(&[("favicon.svg", "<svg/>")]);
        let root = root.to_str().unwrap();
        db::ensure_project(t.ctx.db(), root);

        refresh_all(&t.ctx);
        assert_eq!(
            db::project_icon_path(t.ctx.db(), root).as_deref(),
            Some("favicon.svg")
        );
        assert_eq!(
            t.events.take(),
            [("projects://changed".to_string(), serde_json::Value::Null)]
        );

        refresh_all(&t.ctx);
        assert!(t.events.take().is_empty());
    }

    #[test]
    fn reads_an_icon_as_a_data_url() {
        let root = project(&[("favicon.svg", "<svg/>")]);
        assert_eq!(
            icon_data_url(&root, "favicon.svg").as_deref(),
            Some("data:image/svg+xml;base64,PHN2Zy8+")
        );
    }
}
