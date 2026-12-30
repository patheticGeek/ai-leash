//! The project's HTML files as pages: what the Browser tab of an `.html` file
//! may load, and from where. Each opened file gets an origin of its own
//! (`http://project-<token>.localhost`) whose paths are the checkout's, so its
//! links, stylesheets, scripts and images work as they do on a web server.
//! There's no server: `browser::files` answers the browser's requests with what
//! `Site::answer` gives. See docs/features/browser.md ("HTML files").

use crate::commands;
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Component, Path, PathBuf},
};
use url::Url;

/// Every request for a page's own files, as the protocol writes patterns.
/// `.localhost` names are this computer's own, so its pages may use all that a
/// secure one may.
pub const PATTERN: &str = "http://project-*.localhost/*";
const START: &str = "project-";
const END: &str = ".localhost";

/// The most the browser takes in one message, before it hangs up: Chromium's
/// `kReceiveBufferSizeForDevTools` (`devtools_pipe_handler.cc`).
const MESSAGE: usize = 100 * 1024 * 1024;
/// What fits in one as base64, with room for what's around it.
const MOST: usize = MESSAGE / 4 * 3 - 64 * 1024;

/// Whether it's the address of such a page, whichever.
pub fn is_address(url: &Url) -> bool {
    let host = url.host_str().unwrap_or_default();
    host.starts_with(START) && host.ends_with(END)
}

/// Whether a file is shown as a page, by its name.
pub fn is_page(file: &Path) -> bool {
    let extension = file.extension().unwrap_or_default().to_string_lossy();
    matches!(extension.to_ascii_lowercase().as_str(), "html" | "htm")
}

/// What one origin serves.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Site {
    /// The checkout. Nothing outside it is served.
    root: PathBuf,
    /// The folder of the file that was opened, under `root`.
    entry_dir: PathBuf,
}

/// The sites opened this run, each with its origin.
#[derive(Debug, Default)]
pub struct Sites(Vec<(String, Site)>);

impl Sites {
    /// The origin `site` is served from: the same one each time it's opened,
    /// and not to be guessed, since a page could ask for another project's.
    pub fn origin(&mut self, site: &Site) -> String {
        if let Some((origin, _)) = self.0.iter().find(|(_, known)| known == site) {
            return origin.clone();
        }
        let token = uuid::Uuid::new_v4().simple();
        let origin = format!("http://{START}{token}{END}");
        self.0.push((origin.clone(), site.clone()));
        origin
    }

    /// The site an address is on.
    pub fn at(&self, url: &Url) -> Option<&Site> {
        let origin = url.origin().ascii_serialization();
        let mut sites = self.0.iter();
        sites.find(|(known, _)| *known == origin).map(|(_, s)| s)
    }
}

/// A file's path, as an address has it.
pub fn encoded(path: &str) -> String {
    let mut url = Url::parse("http://localhost").expect("it's one");
    url.set_path(path);
    url.path().to_string()
}

fn decoded(url: &Url) -> String {
    let path = percent_encoding::percent_decode_str(url.path());
    path.decode_utf8_lossy().into_owned()
}

/// `file`'s path from `root`, with `/` in front.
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

/// What the browser is told of a request.
#[derive(Debug)]
pub struct Answer {
    pub status: u16,
    pub headers: Vec<(&'static str, String)>,
    pub body: Vec<u8>,
}

impl Site {
    /// The site of the HTML file at `path` in a checkout, and the file's path
    /// there.
    pub fn of(root: &Path, path: &str) -> Result<(Self, String), String> {
        let root = root.canonicalize().map_err(|e| e.to_string())?;
        let file = commands::resolve_within_root(&root, path)?;
        // Said here, where the tab can show it, not by the page.
        File::open(&file).map_err(|e| e.to_string())?;
        if !is_page(&file) {
            return Err("This isn't an HTML file.".into());
        }
        let entry_dir = file.parent().ok_or("invalid path")?.to_path_buf();
        let path = page_path(&root, &file);
        Ok((Self { root, entry_dir }, path))
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// A file's path here, if it's in the checkout.
    pub fn path_of(&self, file: &Path) -> Option<String> {
        let file = file.canonicalize().ok()?;
        file.starts_with(&self.root)
            .then(|| page_path(&self.root, &file))
    }

    /// The file an address of this site shows: its path here, and its own
    /// address on this computer.
    pub fn shown(&self, url: &Url) -> (String, String) {
        let path = decoded(url);
        let file = match self.find(&path) {
            Found::File(file) => file,
            Found::Folder | Found::Missing => self.root.join(path.trim_start_matches('/')),
        };
        let address = Url::from_file_path(&file).map(|mut address| {
            address.set_query(url.query());
            address.set_fragment(url.fragment());
            address.to_string()
        });
        (page_path(&self.root, &file), address.unwrap_or(path))
    }

    /// The file an address leads to that isn't a page, so it's the app's to
    /// open.
    pub fn other_file(&self, url: &Url) -> Option<PathBuf> {
        match self.find(&decoded(url)) {
            Found::File(file) if !is_page(&file) => Some(file),
            _ => None,
        }
    }

    /// What's at an address. `range` is what the request says it wants of it, as
    /// a player does that goes on somewhere in a film.
    pub fn answer(&self, url: &Url, range: Option<&str>) -> Answer {
        let path = decoded(url);
        let file = match self.find(&path) {
            Found::File(file) => file,
            Found::Folder => {
                // The slash its relative links need.
                let mut to = url.clone();
                to.set_path(&format!("{}/", url.path()));
                let mut answer = Answer::new(302, "text/plain", Vec::new());
                answer.headers.push(("Location", to.into()));
                return answer;
            }
            Found::Missing => return Answer::new(404, HTML, missing_page(&path)),
        };
        let answer = Self::read(&file, range);
        answer.unwrap_or_else(|e| Answer::new(500, "text/plain", e.to_string().into()))
    }

    fn read(file: &Path, range: Option<&str>) -> std::io::Result<Answer> {
        let mut opened = File::open(file)?;
        let length = opened.metadata()?.len();
        let part = range.and_then(|range| part_of(range, length));
        let (first, last) = part.unwrap_or((0, length.saturating_sub(1)));
        if part.is_none() && length > MOST as u64 {
            let why = "This file is too big to load at once.";
            return Ok(Answer::new(413, "text/plain", why.into()));
        }
        let mut bytes = Vec::new();
        opened.seek(SeekFrom::Start(first))?;
        let wanted = (last + 1 - first).min(MOST as u64);
        opened.take(wanted).read_to_end(&mut bytes)?;
        let mut answer = Answer::new(200, &mime_type(file, &bytes, first == 0), bytes);
        answer.headers.push(("Accept-Ranges", "bytes".into()));
        if part.is_some() {
            let last = first + (answer.body.len() as u64).saturating_sub(1);
            answer.status = 206;
            let range = format!("bytes {first}-{last}/{length}");
            answer.headers.push(("Content-Range", range));
        }
        Ok(answer)
    }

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
}

const HTML: &str = "text/html; charset=utf-8";

impl Answer {
    fn new(status: u16, mime: &str, body: Vec<u8>) -> Self {
        let headers = vec![
            ("Content-Type", mime.to_string()),
            // The file as it is now, on every load.
            ("Cache-Control", "no-store".into()),
            // A website that learns the address can't use what's there.
            ("Cross-Origin-Resource-Policy", "same-origin".into()),
        ];
        Self {
            status,
            headers,
            body,
        }
    }
}

/// The first and last byte of the one part a `Range` asks for. Anything else it
/// may say is answered with the whole file, which is always right.
fn part_of(range: &str, length: u64) -> Option<(u64, u64)> {
    let (first, last) = range.strip_prefix("bytes=")?.split_once('-')?;
    let end = length.checked_sub(1)?;
    let first = first.parse().ok()?;
    let last = if last.is_empty() {
        end
    } else {
        last.parse::<u64>().ok()?.min(end)
    };
    (first <= last).then_some((first, last))
}

/// By extension for the types a browser won't run or show under another name,
/// otherwise by how the file starts.
fn mime_type(file: &Path, bytes: &[u8], is_start: bool) -> String {
    let extension = file.extension().unwrap_or_default().to_string_lossy();
    let known = match extension.to_ascii_lowercase().as_str() {
        "html" | "htm" => "text/html",
        "js" | "mjs" => "text/javascript",
        "css" => "text/css",
        "json" | "map" | "webmanifest" => "application/json",
        "svg" => "image/svg+xml",
        "xml" => "application/xml",
        "wasm" => "application/wasm",
        "txt" | "md" | "csv" => "text/plain",
        _ => match infer::get(bytes).filter(|_| is_start) {
            Some(kind) => kind.mime_type(),
            None if is_start && std::str::from_utf8(bytes).is_ok() => "text/plain",
            None => "application/octet-stream",
        },
    };
    let is_utf8 = known.starts_with("text/") && std::str::from_utf8(bytes).is_ok();
    let charset = if is_utf8 { "; charset=utf-8" } else { "" };
    format!("{known}{charset}")
}

/// The page for an address with nothing behind it.
fn missing_page(path: &str) -> Vec<u8> {
    let shown = path
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    let html = format!(
        "<!doctype html><title>Not found</title>\
         <body style=\"font-family: system-ui; margin: 2rem\">\
         <h1 style=\"font-size: 1.25rem\">Page not found</h1>\
         <p>There's no <code>{shown}</code> in this project.</p>"
    );
    html.into()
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

    /// What `url`, from the site's top, is answered with: the status, a header
    /// and the body.
    fn answer(site: &Site, url: &str, range: Option<&str>, header: &str) -> (u16, String, String) {
        let url = Url::parse(&format!("http://project-a.localhost{url}")).unwrap();
        let answer = site.answer(&url, range);
        let mut headers = answer.headers.iter();
        let value = headers.find(|(name, _)| *name == header);
        let value = value.map(|(_, value)| value.clone()).unwrap_or_default();
        (
            answer.status,
            value,
            String::from_utf8(answer.body).unwrap(),
        )
    }

    #[test]
    fn a_request_is_answered_as_by_a_server() {
        let files = ["a b.html", "docs/index.html", "notes", "x.js"];
        let (dir, site) = site(&files, "a b.html");
        fs::write(dir.path().join("a b.html"), "<p>ä").unwrap();
        fs::write(dir.path().join("ten"), "0123456789").unwrap();
        let mime = |url: &str| answer(&site, url, None, "Content-Type").1;
        assert_eq!(mime("/a%20b.html?x#y"), "text/html; charset=utf-8");
        assert_eq!(mime("/x.js"), "text/javascript; charset=utf-8");
        assert_eq!(mime("/notes"), "text/plain; charset=utf-8");
        assert_eq!(
            answer(&site, "/docs?x", None, "Location"),
            (
                302,
                "http://project-a.localhost/docs/?x".into(),
                String::new()
            )
        );
        let (status, _, body) = answer(&site, "/%3Cb%3E", None, "");
        assert!(status == 404 && body.contains("&lt;b&gt;") && !body.contains("<b>"));

        let part = |range| answer(&site, "/ten", Some(range), "Content-Range");
        let is = |status, range: &str, body: &str| (status, range.to_string(), body.to_string());
        assert_eq!(part("bytes=0-"), is(206, "bytes 0-9/10", "0123456789"));
        assert_eq!(part("bytes=7-99"), is(206, "bytes 7-9/10", "789"));
        assert_eq!(part("bytes=-3"), is(200, "", "0123456789"));
        assert_eq!(part("bytes=10-"), is(200, "", "0123456789"));
    }

    #[test]
    fn a_file_too_big_for_one_message_comes_in_parts() {
        let (dir, site) = site(&["index.html"], "index.html");
        let file = File::create(dir.path().join("film")).unwrap();
        let length = MOST as u64 + 10;
        file.set_len(length).unwrap();
        assert_eq!(answer(&site, "/film", None, "").0, 413);
        let (status, range, body) = answer(&site, "/film", Some("bytes=5-"), "Content-Range");
        assert_eq!((status, body.len()), (206, MOST));
        assert_eq!(range, format!("bytes 5-{}/{length}", MOST + 4));
    }

    #[test]
    fn a_page_is_known_by_its_file() {
        let files = ["about.html", "docs/index.html", "a.md", ".env"];
        let (_dir, site) = site(&files, "about.html");
        let url = |path: &str| Url::parse(&format!("http://project-a.localhost{path}")).unwrap();
        let (path, address) = site.shown(&url("/about?x=1#y"));
        assert_eq!(path, "/about.html");
        let file = Url::from_file_path(site.root.join("about.html")).unwrap();
        assert_eq!(address, format!("{file}?x=1#y"));
        assert_eq!(site.shown(&url("/docs/")).0, "/docs/index.html");
        assert_eq!(site.shown(&url("/nope")).0, "/nope");
        assert_eq!(site.other_file(&url("/a.md")), Some(site.root.join("a.md")));
        assert_eq!(site.other_file(&url("/about")), None);
        assert_eq!(site.other_file(&url("/.env")), None);
    }

    #[test]
    fn a_site_is_a_page_in_the_checkout() {
        let (dir, _) = site(&["a/b.html", "a/c.md"], "a/b.html");
        let of = |path: &str| Site::of(dir.path(), path);
        let (site, path) = of("a/b.html").unwrap();
        assert_eq!(
            (path.as_str(), site.entry_dir.ends_with("a")),
            ("/a/b.html", true)
        );
        for path in ["a/c.md", "a/gone.html", "../b.html"] {
            assert!(of(path).is_err(), "{path}");
        }
    }

    #[test]
    fn a_site_keeps_its_origin_and_others_have_their_own() {
        let mut sites = Sites::default();
        let site = |root: &str| Site {
            root: root.into(),
            entry_dir: root.into(),
        };
        let origin = sites.origin(&site("/a"));
        assert_eq!(sites.origin(&site("/a")), origin);
        assert_ne!(sites.origin(&site("/b")), origin);
        let at = |url: &str| sites.at(&Url::parse(url).unwrap()).cloned();
        assert_eq!(at(&format!("{origin}/x.html")), Some(site("/a")));
        for other in [
            format!("{origin}:81/"),
            origin.replace("http", "https"),
            "http://project-x.localhost/".into(),
        ] {
            assert_eq!(at(&other), None, "{other}");
        }
        assert!(is_address(&Url::parse(&origin).unwrap()));
        assert!(!is_address(&Url::parse("http://app.localhost/").unwrap()));
    }
}
