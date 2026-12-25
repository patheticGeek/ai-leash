//! The project's HTML files as pages: what an `.html` file's browser tab may
//! load, and from where. Each opened page gets an origin of its own
//! (`project-page://<token>.localhost/…`) whose paths are the checkout's, so
//! its links, stylesheets, scripts and images work as they do on a web server.
//! The desktop shell serves it (`page_protocol.rs`) and the frontend shows it
//! in a sandboxed frame. See docs/features/browser.md ("HTML files").
//!
//! The page can read the project, so it must not be able to send anything
//! out: `content_security_policy` allows its own origin and nothing else, and
//! the app's own page (`index.html`) refuses to let a frame go anywhere else.

use crate::{app_context::AppContext, commands, state::blocking};
use serde::Serialize;
use std::{
    collections::HashMap,
    path::{Component, Path, PathBuf},
    sync::Mutex,
};

/// The URL scheme pages are served under.
pub const SCHEME: &str = "project-page";

/// Runs in every page, before its own scripts.
const BOOTSTRAP: &str = include_str!("project_pages.js");

/// What one token serves.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Site {
    /// The checkout. Nothing outside it is served.
    root: PathBuf,
    /// The folder of the file that was opened, under `root`.
    entry_dir: PathBuf,
}

/// The pages opened this run, by token (`AppState::project_pages`).
#[derive(Debug, Default)]
pub struct ProjectPages(Mutex<HashMap<String, Site>>);

impl ProjectPages {
    /// The token `site` is served under: the same one each time it's opened,
    /// and not to be guessed, since a page could ask for another project's.
    fn token(&self, site: Site) -> String {
        let mut sites = self.0.lock().unwrap();
        if let Some((token, _)) = sites.iter().find(|(_, s)| **s == site) {
            return token.clone();
        }
        let token = uuid::Uuid::new_v4().simple().to_string();
        sites.insert(token.clone(), site);
        token
    }

    /// The site a request's host names.
    pub fn site(&self, host: &str) -> Option<Site> {
        let token = host.strip_suffix(".localhost")?;
        self.0.lock().unwrap().get(token).cloned()
    }
}

/// `open_project_page`'s reply.
#[derive(Debug, Clone, Serialize)]
pub struct ProjectPage {
    /// `<scheme>://<host>`, without a slash at the end.
    pub origin: String,
    /// The file's path from there, decoded, with `/` in front.
    pub path: String,
}

/// Gives the HTML file at `path` in `thread_id`'s checkout an address.
pub async fn open_project_page(
    ctx: &AppContext,
    thread_id: Option<String>,
    path: String,
) -> Result<ProjectPage, String> {
    let state = ctx.state.clone();
    blocking(move || {
        let root = commands::get_thread_or_view_root(&state, thread_id.as_deref())?
            .canonicalize()
            .map_err(|e| e.to_string())?;
        let file = commands::resolve_within_root(&root, &path)?;
        // Said here, where the tab can show it, not by the page.
        std::fs::File::open(&file).map_err(|e| e.to_string())?;
        let entry_dir = file.parent().ok_or("invalid path")?.to_path_buf();
        let path = page_path(&root, &file);
        let token = state.project_pages.token(Site { root, entry_dir });
        Ok(ProjectPage {
            origin: origin(&format!("{token}.localhost")),
            path,
        })
    })
    .await
}

/// The file behind a link on a page of `origin`, `path` being its address's,
/// decoded: a page finds files by more than their place in the project.
pub async fn find_project_page_file(
    ctx: &AppContext,
    origin: String,
    path: String,
) -> Result<String, String> {
    let state = ctx.state.clone();
    blocking(move || {
        let url = url::Url::parse(&origin).map_err(|e| e.to_string())?;
        let host = url.host_str().unwrap_or_default();
        let host = host.strip_prefix(&format!("{SCHEME}.")).unwrap_or(host);
        let site = state.project_pages.site(host).ok_or("no such page")?;
        match site.find(&path) {
            Found::File(file) => Ok(file.display().to_string()),
            Found::Folder | Found::Missing => Err("no such file in this project".into()),
        }
    })
    .await
}

/// The origin a page sees for itself. WebView2 has no custom schemes of its
/// own; there the scheme is the first label of an http host.
pub fn origin(host: &str) -> String {
    if cfg!(windows) {
        format!("http://{SCHEME}.{host}")
    } else {
        format!("{SCHEME}://{host}")
    }
}

/// `file`'s path from `root`, as a page's address has it.
fn page_path(root: &Path, file: &Path) -> String {
    let relative = file.strip_prefix(root).unwrap_or(file);
    let mut path = String::new();
    for part in relative.components() {
        path.push('/');
        path.push_str(&part.as_os_str().to_string_lossy());
    }
    path
}

/// What an address stands for.
#[derive(Debug, PartialEq, Eq)]
pub enum Found {
    File(PathBuf),
    /// A folder with an index page, asked for without the slash its relative
    /// links need.
    Folder,
    Missing,
}

impl Site {
    /// The file for `path` (decoded, `/` in front), looked up as static hosts
    /// do: a folder is its `index.html`, and `/about` can be `/about.html`.
    ///
    /// A site is often a folder of the project (`dist/`, `public/`) whose links
    /// start at its own top, so what isn't at the checkout's is looked for from
    /// the opened file's folder up.
    pub fn find(&self, path: &str) -> Found {
        let relative = Path::new(path.trim_start_matches('/'));
        // The URL parser folds `..`; one that got here was encoded.
        let is_plain = relative
            .components()
            .all(|part| matches!(part, Component::Normal(_)));
        if !is_plain {
            return Found::Missing;
        }
        let bases = std::iter::once(self.root.as_path()).chain(
            self.entry_dir
                .ancestors()
                .take_while(|dir| *dir != self.root),
        );
        for base in bases {
            let target = base.join(relative);
            if target.is_dir() {
                let Some(index) = self.servable(&target.join("index.html")) else {
                    continue;
                };
                let has_slash = path.is_empty() || path.ends_with('/');
                return if has_slash {
                    Found::File(index)
                } else {
                    Found::Folder
                };
            }
            if let Some(file) = self.servable(&target) {
                return Found::File(file);
            }
            if relative.file_name().is_some() && relative.extension().is_none() {
                if let Some(file) = self.servable(&target.with_extension("html")) {
                    return Found::File(file);
                }
            }
        }
        Found::Missing
    }

    /// `file` with its links followed, if it's a file a page may have: in the
    /// checkout, and not hidden (`.env`, `.git/`), unless the opened page is in
    /// that hidden folder itself.
    fn servable(&self, file: &Path) -> Option<PathBuf> {
        let file = file.canonicalize().ok()?;
        let relative = file.strip_prefix(&self.root).ok()?;
        let beside_page = file.strip_prefix(&self.entry_dir).unwrap_or(relative);
        let is_hidden = beside_page
            .components()
            .any(|part| part.as_os_str().to_string_lossy().starts_with('.'));
        (file.is_file() && !is_hidden).then_some(file)
    }

    /// `html`, the file at `file`, with the app's script in front.
    pub fn page(&self, file: &Path, html: &[u8]) -> Vec<u8> {
        with_bootstrap(&page_path(&self.root, file), html)
    }
}

/// The page for an address with nothing behind it.
pub fn missing_page(path: &str) -> Vec<u8> {
    let shown = path
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    let html = format!(
        "<!doctype html><meta charset=\"utf-8\"><title>Not found</title>\
         <body style=\"font-family: system-ui; margin: 2rem\">\
         <h1 style=\"font-size: 1.25rem\">Page not found</h1>\
         <p>There's no <code>{shown}</code> in this project.</p>"
    );
    with_bootstrap(path, html.as_bytes())
}

/// Sends the frame on to the same address with a slash. A page, since custom
/// schemes can't redirect on every system.
pub const ADD_SLASH_PAGE: &str = "<!doctype html><script>\
     location.replace(location.pathname + \"/\" + location.search + location.hash)\
     </script>";

/// The script goes right after a leading doctype, so the page keeps standards
/// mode; the parser hoists it into the page's own head.
fn with_bootstrap(path: &str, html: &[u8]) -> Vec<u8> {
    // JSON is a JavaScript literal; `<` is escaped so that no name can end the
    // script.
    let path = serde_json::Value::from(path)
        .to_string()
        .replace('<', "\\u003c");
    let script = format!(
        "<script>{}</script>",
        BOOTSTRAP.replace("\"__PATH__\"", &path)
    );
    let bom: &[u8] = b"\xef\xbb\xbf";
    let start = if html.starts_with(bom) { bom.len() } else { 0 };
    let at = start + doctype_len(&html[start..]);
    [&html[..at], script.as_bytes(), &html[at..]].concat()
}

/// How far a leading doctype reaches, 0 without one.
fn doctype_len(html: &[u8]) -> usize {
    let blank = html.iter().take_while(|b| b.is_ascii_whitespace()).count();
    let rest = &html[blank..];
    let name = b"<!doctype";
    let is_doctype = rest
        .get(..name.len())
        .is_some_and(|start| start.eq_ignore_ascii_case(name));
    match rest.iter().position(|b| *b == b'>') {
        Some(end) if is_doctype => blank + end + 1,
        _ => 0,
    }
}

/// Everything from the page's own origin, and nothing from anywhere else.
pub fn content_security_policy(origin: &str) -> String {
    format!(
        "default-src 'self' {origin} data: blob: 'unsafe-inline' 'unsafe-eval'; \
         form-action {origin}; base-uri {origin}; object-src 'none'"
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// A project with `files`, and the site of its page `entry`.
    fn site(files: &[&str], entry: &str) -> (tempfile::TempDir, Site) {
        let dir = tempfile::tempdir().unwrap();
        for file in files {
            let file = dir.path().join(file);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, "x").unwrap();
        }
        let root = dir.path().canonicalize().unwrap();
        let entry_dir = root.join(entry).parent().unwrap().to_path_buf();
        (dir, Site { root, entry_dir })
    }

    #[track_caller]
    fn finds(site: &Site, path: &str, file: &str) {
        let expected = Found::File(site.root.join(file));
        assert_eq!(site.find(path), expected, "{path}");
    }

    #[test]
    fn addresses_are_looked_up_like_on_a_static_host() {
        let files = ["index.html", "about.html", "docs/index.html", "css/a.css"];
        let (_dir, site) = site(&files, "index.html");
        finds(&site, "/", "index.html");
        finds(&site, "/about.html", "about.html");
        finds(&site, "/about", "about.html");
        finds(&site, "/docs/", "docs/index.html");
        finds(&site, "/css/a.css", "css/a.css");
        assert_eq!(site.find("/docs"), Found::Folder);
        assert_eq!(site.find("/css/"), Found::Missing);
        assert_eq!(site.find("/nope.html"), Found::Missing);
    }

    #[test]
    fn links_from_the_top_of_a_site_in_a_folder_work() {
        let files = ["a.js", "web/dist/a.js", "web/dist/b.js", "web/c.js"];
        let (_dir, site) = site(&files, "web/dist/index.html");
        finds(&site, "/web/dist/a.js", "web/dist/a.js");
        finds(&site, "/a.js", "a.js");
        finds(&site, "/b.js", "web/dist/b.js");
        finds(&site, "/c.js", "web/c.js");
    }

    #[test]
    fn nothing_outside_the_project_or_hidden_is_served() {
        let files = ["p/index.html", "p/.env", "p/.git/config", "secret"];
        let (_dir, outer) = site(&files, "p/index.html");
        let site = Site {
            root: outer.root.join("p"),
            entry_dir: outer.root.join("p"),
        };
        for path in ["/../secret", "/.env", "/.git/config", "//etc/passwd"] {
            assert_eq!(site.find(path), Found::Missing, "{path}");
        }
        #[cfg(unix)]
        {
            let link = |to: &str, name: &str| {
                std::os::unix::fs::symlink(outer.root.join(to), site.root.join(name)).unwrap()
            };
            link("secret", "out.txt");
            link("p/.env", "env.txt");
            assert_eq!(site.find("/out.txt"), Found::Missing);
            assert_eq!(site.find("/env.txt"), Found::Missing);
        }
    }

    #[test]
    fn a_page_in_a_hidden_folder_has_that_folder() {
        let files = [".mockups/a.html", ".mockups/a.css", ".mockups/.env", ".env"];
        let (_dir, site) = site(&files, ".mockups/a.html");
        finds(&site, "/.mockups/a.css", ".mockups/a.css");
        assert_eq!(site.find("/.mockups/.env"), Found::Missing);
        assert_eq!(site.find("/.env"), Found::Missing);
    }

    #[test]
    fn the_script_goes_after_the_doctype_and_knows_the_path() {
        let (_dir, site) = site(&[], "index.html");
        let page = |name: &str, html: &str| {
            String::from_utf8(site.page(&site.root.join(name), html.as_bytes())).unwrap()
        };
        let html = page("a b.html", "\n<!DOCTYPE html>\n<p>hi");
        assert!(html.starts_with("\n<!DOCTYPE html><script>"));
        assert!(html.ends_with("</script>\n<p>hi"));
        assert!(html.contains("\"/a b.html\""));
        assert!(!html.contains("__PATH__"));
        assert!(page("a.html", "<p>hi").starts_with("<script>"));
        let named = missing_page("/</script><b>");
        assert!(!String::from_utf8(named).unwrap().contains("</script><b>"));
    }

    #[test]
    fn a_site_keeps_its_token_and_others_have_their_own() {
        let pages = ProjectPages::default();
        let site = |root: &str| Site {
            root: root.into(),
            entry_dir: root.into(),
        };
        let token = pages.token(site("/a"));
        assert_eq!(pages.token(site("/a")), token);
        assert_ne!(pages.token(site("/b")), token);
        assert_eq!(pages.site(&format!("{token}.localhost")), Some(site("/a")));
        assert_eq!(pages.site(&token), None);
        assert_eq!(pages.site("other.localhost"), None);
    }
}
