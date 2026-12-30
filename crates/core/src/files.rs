//! A checkout's files: the `files.…` methods that look at them. `fs_ops.rs` has
//! those that change something.
//!
//! A phone that may only look opens none that git ignores (`check_open`):
//! that's where keys and local settings are. It still sees their names.
//!
//! A phone gets a text file a page at a time. Where each begins is found once,
//! for as long as somebody shows the checkout (`Pages`), so that a page of a
//! long file only takes reading that page.

use crate::app_context::AppContext;
use crate::checkouts::for_files;
use crate::commands::{resolve_within_root, OUTSIDE_ROOT_ERROR};
use crate::file_context::rel_string;
use crate::git::is_ignored;
use crate::git_diff::MAX_FILE_LINES;
use crate::git_status;
use crate::host::paging::{cut, page, read_cursor, size, MAX_BYTES};
use crate::host::{blocking, Answer, Caller, Handle};
use crate::state::AppState;
use crate::watch;
use ai_leash_protocol::checkouts::{CheckoutPageParams, CheckoutRef};
use ai_leash_protocol::envelope::{ErrorCode, HostError};
use ai_leash_protocol::files::*;
use ai_leash_protocol::host::Access;
use ai_leash_protocol::registry::*;
use base64::Engine;
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, ErrorKind, Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::time::UNIX_EPOCH;

pub(crate) const IGNORED_NAMES: &[&str] = &[".git", "node_modules", "target", "dist"];

/// Most files `search` finds: they're shown as one flat list, so past this
/// the query is too broad to be useful anyway.
const MAX_FOUND: usize = 200;

/// How much of a file git looks at to tell whether it's text.
const HEAD_BYTES: usize = 8000;

// ---- Where ------------------------------------------------------------------

pub(crate) fn outside() -> HostError {
    HostError::invalid_params("That isn't in this checkout.")
}

pub(crate) fn gone() -> HostError {
    HostError::not_found("That isn't in the checkout any more.")
}

fn unreadable(e: std::io::Error) -> HostError {
    format!("Couldn't read it: {e}").into()
}

/// `path` in the checkout at `root`, whole or from there on, with the links in
/// it followed. Only its folder has to be there.
pub(crate) fn within(root: &Path, path: &str) -> Answer<PathBuf> {
    resolve_within_root(root, path).map_err(|why| {
        // All it says of one inside is that its folder isn't there. That there
        // is something outside isn't told.
        let is_outside = why == OUTSIDE_ROOT_ERROR || inside(root, path).is_err();
        match is_outside {
            true => outside(),
            false => gone(),
        }
    })
}

/// `path` from the checkout at `root` on, there or not.
pub(crate) fn inside(root: &Path, path: &str) -> Answer<String> {
    let from_root = Path::new(path);
    let from_root = match from_root.is_absolute() {
        true => from_root.strip_prefix(root).map_err(|_| outside())?,
        false => from_root,
    };
    let is_plain = |part| matches!(part, Component::Normal(_));
    if path.is_empty() || !from_root.components().all(is_plain) {
        return Err(outside());
    }
    Ok(rel_string(root, from_root))
}

/// The same, also of a whole path that has the links in `root` followed, as
/// agents may write it.
pub(crate) fn rel_of(root: &Path, path: &str) -> Answer<String> {
    inside(root, path).or_else(|_| {
        let there = within(root, path)?;
        let root = root.canonicalize().map_err(unreadable)?;
        Ok(rel_string(&root, &there))
    })
}

/// Something in the checkout.
struct Place {
    path: PathBuf,
    /// From the checkout on.
    rel: String,
}

fn place_of(root: &Path, path: &str) -> Answer<Place> {
    let there = within(root, path)?;
    if !there.exists() {
        return Err(gone());
    }
    Ok(Place {
        path: there,
        rel: rel_of(root, path)?,
    })
}

/// The same, for a file: a folder has nothing to read, and what's neither may
/// never answer.
fn file_of(root: &Path, path: &str) -> Answer<Place> {
    let place = place_of(root, path)?;
    if !place.path.is_file() {
        return Err(HostError::invalid_params("That isn't a file."));
    }
    Ok(place)
}

/// Whether what's in the file at `rel`, there or not, is only for those who may
/// write: git ignores it, or it's git's own.
pub(crate) fn is_private(root: &Path, rel: &str) -> Answer<bool> {
    let root = root.canonicalize().map_err(unreadable)?;
    let path = root.join(rel);
    let name = path.file_name().unwrap_or_default();
    let named = path.parent().map_or(root.clone(), real).join(name);
    // A link is as closed as what it leads to.
    for path in [real(&path), named] {
        let is_git = |part: Component| part.as_os_str().eq_ignore_ascii_case(".git");
        let is_closed = match path.strip_prefix(&root) {
            Ok(inside) if !inside.components().any(is_git) => is_ignored(&root, &path)?,
            _ => true,
        };
        if is_closed {
            return Ok(true);
        }
    }
    Ok(false)
}

pub(crate) fn check_open(caller: &Caller, root: &Path, rel: &str) -> Answer<()> {
    if caller.access() >= Access::ReadWrite || !is_private(root, rel)? {
        return Ok(());
    }
    let why = "Git ignores this file, so a device that may only look can't open it. \
               Give this one Read & write on the computer, in Settings > Connectivity.";
    Err(HostError::new(ErrorCode::NotAllowed, why))
}

/// `path` with the links in it followed, as far as it's there.
fn real(path: &Path) -> PathBuf {
    path.canonicalize()
        .unwrap_or_else(|_| match (path.parent(), path.file_name()) {
            (Some(folder), Some(name)) => real(folder).join(name),
            _ => path.into(),
        })
}

// ---- The tree ---------------------------------------------------------------

/// Files the side panel shows in a viewer rather than as text: the same list as
/// `fileKinds.ts` in `@ai-leash/core/workspace` (`MEDIA_TYPES`, plus SVG, which is text
/// with an image Preview). Keep the two in step.
pub(crate) const VIEWABLE_MEDIA_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico", "pdf", "svg",
];

/// Whether there's something to show of this file: it's an image or PDF by its
/// extension, or text by a look at how it begins. An unreadable file can't be
/// shown either.
pub(crate) fn can_view_file(path: &Path) -> bool {
    let ext = path.extension().and_then(|e| e.to_str());
    let ext = ext.map(str::to_ascii_lowercase);
    if ext.is_some_and(|e| VIEWABLE_MEDIA_EXTENSIONS.contains(&e.as_str())) {
        return true;
    }
    let Ok(file) = File::open(path) else {
        return false;
    };
    let mut head = Vec::with_capacity(HEAD_BYTES);
    let read = file.take(HEAD_BYTES as u64).read_to_end(&mut head);
    read.is_ok() && looks_like_text(&head)
}

/// Git's own test, and that it decodes.
fn looks_like_text(head: &[u8]) -> bool {
    if head.contains(&0) {
        return false;
    }
    match std::str::from_utf8(head) {
        Ok(_) => true,
        // Only a multi-byte character split by where it was cut.
        Err(e) => e.error_len().is_none(),
    }
}

fn list(folder: &Path) -> Answer<Vec<FolderEntry>> {
    let mut entries = Vec::new();
    for entry in std::fs::read_dir(folder).map_err(unreadable)? {
        let entry = entry.map_err(unreadable)?;
        let name = entry.file_name().to_string_lossy().to_string();
        if IGNORED_NAMES.contains(&name.as_str()) {
            continue;
        }
        let path = entry.path();
        let is_dir = path.is_dir();
        entries.push(FolderEntry {
            name,
            is_dir,
            cannot_open: !is_dir && !can_view_file(&path),
        });
    }
    entries.sort_by_cached_key(|entry| (!entry.is_dir, entry.name.to_lowercase()));
    Ok(entries)
}

/// The files (not folders) whose path has every word of `query` in it, in
/// whatever case. Those that git ignores aren't looked at, as the agents' own
/// `grep` doesn't.
pub(crate) fn search(root: &Path, query: &str) -> FoundFiles {
    let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
    if words.is_empty() {
        return FoundFiles::default();
    }
    let walker = ignore::WalkBuilder::new(root)
        .hidden(false)
        .filter_entry(|e| !IGNORED_NAMES.contains(&e.file_name().to_string_lossy().as_ref()))
        .build();
    let files = walker
        .flatten()
        .filter(|entry| entry.file_type().is_some_and(|t| t.is_file()));
    let found = files.filter_map(|entry| {
        let path = rel_string(root, entry.path());
        let lowercase = path.to_lowercase();
        let is_found = words.iter().all(|word| lowercase.contains(word.as_str()));
        is_found.then(|| FoundFile {
            cannot_open: !can_view_file(entry.path()),
            path,
        })
    });
    // One more says that there are.
    let mut files: Vec<FoundFile> = found.take(MAX_FOUND + 1).collect();
    let is_cut = files.len() > MAX_FOUND;
    files.truncate(MAX_FOUND);
    files.sort_by_cached_key(|file| file.path.to_lowercase());
    FoundFiles { files, is_cut }
}

impl Handle for FilesList {
    async fn handle(ctx: &AppContext, caller: &Caller, p: ListFolderParams) -> Answer<Folder> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || {
            let root = for_files(&ctx.state, &caller, &p.checkout)?;
            let folder = match p.path.filter(|path| !path.is_empty()) {
                Some(path) => place_of(&root, &path)?.path,
                None => root,
            };
            if !folder.is_dir() {
                return Err(HostError::invalid_params("That isn't a folder."));
            }
            let had = read_cursor(p.cursor.as_deref())?;
            let left = list(&folder)?.into_iter().skip(had);
            let (entries, has_more) = page(&caller, left);
            Ok(Folder {
                next_cursor: has_more.then(|| (had + entries.len()).to_string()),
                entries,
            })
        })
        .await
    }
}

impl Handle for FilesSearch {
    async fn handle(ctx: &AppContext, caller: &Caller, p: SearchFilesParams) -> Answer<FoundFiles> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || {
            let root = for_files(&ctx.state, &caller, &p.checkout)?;
            let found = search(&root, &p.query);
            let (files, has_more) = page(&caller, found.files.into_iter());
            Ok(FoundFiles {
                files,
                is_cut: found.is_cut || has_more,
            })
        })
        .await
    }
}

impl Handle for FilesChanges {
    async fn handle(
        ctx: &AppContext,
        caller: &Caller,
        p: CheckoutPageParams,
    ) -> Answer<FileChanges> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || {
            let root = for_files(&ctx.state, &caller, &p.checkout)?;
            let Some(all) = git_status::read(&root) else {
                return Ok(FileChanges {
                    is_not_a_repository: true,
                    ..Default::default()
                });
            };
            let left = all.into_iter();
            let left = left.filter(|f| p.cursor.as_ref().is_none_or(|last| f.path > *last));
            let (files, has_more) = page(&caller, left);
            Ok(FileChanges {
                next_cursor: files.last().filter(|_| has_more).map(|f| f.path.clone()),
                files,
                is_not_a_repository: false,
            })
        })
        .await
    }
}

// ---- A file -----------------------------------------------------------------

/// Another one once the file is written again.
fn version(file: &File) -> Answer<(String, u64)> {
    let about = file.metadata().map_err(unreadable)?;
    let at = about.modified().ok();
    let at = at.and_then(|at| at.duration_since(UNIX_EPOCH).ok());
    let at = at.map_or(0, |at| at.as_nanos());
    Ok((format!("{at:x}-{:x}", about.len()), about.len()))
}

/// Whether `text` begins as text does. The rest of it does too, as it decodes.
fn has_early_nul(seen: usize, text: &[u8]) -> bool {
    let head = text.iter().take(HEAD_BYTES.saturating_sub(seen));
    head.copied().any(|byte| byte == 0)
}

/// All of a file, for the window. `None`: it isn't text.
fn whole(bytes: Vec<u8>) -> Option<FileText> {
    if has_early_nul(0, &bytes) {
        return None;
    }
    let text = String::from_utf8(bytes).ok()?;
    Some(FileText {
        page_count: 1,
        first_line: 1,
        line_count: text.split_inclusive('\n').count(),
        text,
        ..Default::default()
    })
}

/// Where the pages of a text file begin, while it has this version. A page has
/// as many lines as a file's diff at most, and no more than `MAX_BYTES` in a
/// message.
pub(crate) struct Pages {
    version: String,
    starts: Vec<PageStart>,
    line_count: usize,
}

struct PageStart {
    byte: u64,
    /// Its first line, from 1.
    line: usize,
}

/// Those of a checkout's files that were read last, by their path.
pub(crate) type Paged = HashMap<PathBuf, Arc<Pages>>;

/// `None`: it isn't text.
fn pages_of(mut file: impl BufRead, version: &str) -> std::io::Result<Option<Pages>> {
    let mut pages = Pages {
        version: version.into(),
        starts: vec![PageStart { byte: 0, line: 1 }],
        line_count: 0,
    };
    // Of the page that's being read.
    let (mut lines, mut bytes) = (0, 0);
    let (mut raw, mut seen) = (Vec::new(), 0);
    while file.read_until(b'\n', &mut raw)? > 0 {
        let text = std::str::from_utf8(&raw).ok();
        let Some(text) = text.filter(|_| !has_early_nul(seen, &raw)) else {
            return Ok(None);
        };
        let line_size = size(&text);
        if lines > 0 && (lines == MAX_FILE_LINES || bytes + line_size > MAX_BYTES) {
            pages.starts.push(PageStart {
                byte: seen as u64,
                line: pages.line_count + 1,
            });
            (lines, bytes) = (0, 0);
        }
        lines += 1;
        bytes += line_size;
        pages.line_count += 1;
        seen += raw.len();
        raw.clear();
    }
    Ok(Some(pages))
}

impl Pages {
    /// The page asked for, or else the one with `line` on it, or else the first.
    fn read(
        &self,
        file: &mut (impl Read + Seek),
        page: Option<usize>,
        line: Option<usize>,
    ) -> std::io::Result<FileText> {
        let begun = |line| self.starts.iter().filter(move |start| start.line <= line);
        let at = match (page, line) {
            (Some(page), _) => page.min(self.starts.len() - 1),
            (None, Some(line)) => begun(line).count().saturating_sub(1),
            (None, None) => 0,
        };
        let start = &self.starts[at];
        file.seek(SeekFrom::Start(start.byte))?;
        let mut raw = Vec::new();
        match self.starts.get(at + 1) {
            Some(next) => file.take(next.byte - start.byte).read_to_end(&mut raw)?,
            None => file.read_to_end(&mut raw)?,
        };
        // Written meanwhile, it may not decode. The next page then has another
        // version.
        let mut text = String::from_utf8_lossy(&raw).into_owned();
        let mut is_cut = false;
        if size(&text) > MAX_BYTES {
            // One line, as more would be more pages.
            let end = text.trim_end_matches(['\n', '\r']).len();
            let end = text.split_off(end);
            // JSON writes a byte as six at most.
            is_cut = cut(&mut text, MAX_BYTES / 6);
            text.push_str(&end);
        }
        Ok(FileText {
            text,
            page: at,
            page_count: self.starts.len(),
            first_line: start.line,
            line_count: self.line_count,
            is_cut,
            ..Default::default()
        })
    }
}

/// `pages_of`, once for each version of a file in a checkout that's shown.
fn known_pages(
    state: &AppState,
    root: &Path,
    path: &Path,
    file: &File,
    version: &str,
) -> std::io::Result<Option<Arc<Pages>>> {
    let shown = watch::shown(state, root);
    if let Some(shown) = &shown {
        let paged = shown.paged.lock().unwrap();
        let known = paged.get(path).filter(|pages| pages.version == version);
        if let Some(pages) = known {
            return Ok(Some(pages.clone()));
        }
    }
    let pages = pages_of(BufReader::new(file), version)?.map(Arc::new);
    if let (Some(shown), Some(pages)) = (shown, &pages) {
        let mut paged = shown.paged.lock().unwrap();
        paged.insert(path.into(), pages.clone());
    }
    Ok(pages)
}

impl Handle for FilesText {
    async fn handle(ctx: &AppContext, caller: &Caller, p: ReadTextParams) -> Answer<FileText> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || {
            let root = for_files(&ctx.state, &caller, &p.checkout)?;
            let Place { path, rel } = file_of(&root, &p.path)?;
            check_open(&caller, &root, &rel)?;
            let mut file = File::open(&path).map_err(unreadable)?;
            let (version, _) = version(&file)?;
            let text = if caller == Caller::Window {
                let mut bytes = Vec::new();
                file.read_to_end(&mut bytes).map_err(unreadable)?;
                whole(bytes)
            } else {
                let pages = known_pages(&ctx.state, &root, &path, &file, &version);
                let pages = pages.map_err(unreadable)?;
                let read = pages.map(|pages| pages.read(&mut file, p.page, p.line));
                read.transpose().map_err(unreadable)?
            };
            let is_not_text = text.is_none();
            Ok(FileText {
                path: rel,
                version,
                is_not_text,
                ..text.unwrap_or_default()
            })
        })
        .await
    }
}

impl Handle for FilesBytes {
    async fn handle(ctx: &AppContext, caller: &Caller, p: ReadBytesParams) -> Answer<FileBytes> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || {
            let root = for_files(&ctx.state, &caller, &p.checkout)?;
            let Place { path, rel } = file_of(&root, &p.path)?;
            check_open(&caller, &root, &rel)?;
            piece_of(&path, p.offset.unwrap_or(0), &caller)
        })
        .await
    }
}

/// The piece of the file at `path` from `offset` on that fits in a message to
/// `caller`.
pub(crate) fn piece_of(path: &Path, offset: u64, caller: &Caller) -> Answer<FileBytes> {
    let mut file = File::open(path).map_err(unreadable)?;
    let (version, size) = version(&file)?;
    file.seek(SeekFrom::Start(offset)).map_err(unreadable)?;
    let mut piece = Vec::new();
    // Base64 writes three as four.
    let mut rest = file.take((caller.max_bytes() / 4 * 3) as u64);
    rest.read_to_end(&mut piece).map_err(unreadable)?;
    Ok(FileBytes {
        data: base64::engine::general_purpose::STANDARD.encode(piece),
        size,
        version,
    })
}

/// The version of the file at `path`. `None`: there's none.
fn version_at(path: &Path) -> Answer<Option<String>> {
    match File::open(path) {
        Ok(file) => Ok(Some(version(&file)?.0)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(unreadable(e)),
    }
}

impl Handle for FilesWrite {
    async fn handle(
        ctx: &AppContext,
        caller: &Caller,
        p: WriteFileParams,
    ) -> Answer<WriteFileResult> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || {
            let root = for_files(&ctx.state, &caller, &p.checkout)?;
            let path = within(&root, &p.path)?;
            if path.is_symlink() {
                // What it leads to isn't there, so neither is it known where.
                return Err(gone());
            }
            if p.version.is_some() {
                let now = version_at(&path)?;
                if now != p.version {
                    return Ok(WriteFileResult::Changed { version: now });
                }
            }
            let written = std::fs::write(&path, p.text);
            written.map_err(|e| format!("Couldn't write it: {e}"))?;
            let version = version_at(&path)?.ok_or_else(gone)?;
            Ok(WriteFileResult::Written { version })
        })
        .await
    }
}

// ---- The desktop's shell ----------------------------------------------------

/// Where something in a checkout is, for the shell to open it in another app.
pub async fn path_of(ctx: &AppContext, at: CheckoutRef, path: String) -> Result<PathBuf, String> {
    let ctx = ctx.clone();
    let place = blocking(move || {
        let root = for_files(&ctx.state, &Caller::Window, &at)?;
        Ok(place_of(&root, &path)?.path)
    });
    place.await.map_err(|e| e.message)
}

/// What's in a file, for the side panel's image and PDF viewers.
pub async fn read_bytes(
    ctx: &AppContext,
    at: CheckoutRef,
    path: String,
) -> Result<Vec<u8>, String> {
    let path = path_of(ctx, at, path).await?;
    tokio::fs::read(path).await.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::{test_context, TestContext};
    use crate::db;
    use crate::test_support::{follow, git, scratch_dir, temp_repo};
    use serde_json::{json, Value};
    use std::io::Cursor;

    #[test]
    fn can_view_file_takes_text_and_media_only() {
        let dir = scratch_dir().join(format!("ai-leash-view-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.rs"), "fn main() {}\n").unwrap();
        std::fs::write(dir.join("shot.PNG"), [0x89, b'P', b'N', b'G', 0]).unwrap();
        std::fs::write(dir.join("app.bin"), [0x7f, b'E', b'L', b'F', 0, 1]).unwrap();
        std::fs::write(dir.join("latin1.txt"), [b'c', b'a', b'f', 0xe9, b'!']).unwrap();
        assert!(can_view_file(&dir.join("a.rs")));
        assert!(can_view_file(&dir.join("shot.PNG")));
        assert!(!can_view_file(&dir.join("app.bin")));
        assert!(!can_view_file(&dir.join("latin1.txt")));
        assert!(!can_view_file(&dir.join("missing.txt")));
        // A character cut in half by the 8 KB limit is still text.
        assert!(looks_like_text(&"é".as_bytes()[..1]));
        std::fs::remove_dir_all(dir).unwrap();
    }

    fn read(text: &str, page: Option<usize>, line: Option<usize>) -> FileText {
        let pages = pages_of(text.as_bytes(), "").unwrap().unwrap();
        pages.read(&mut Cursor::new(text), page, line).unwrap()
    }

    #[test]
    fn a_short_file_is_one_page() {
        let all = read("one\r\ntwo\n\n", None, None);
        assert_eq!(all.text, "one\r\ntwo\n\n");
        assert_eq!((all.page, all.page_count), (0, 1));
        assert_eq!((all.first_line, all.line_count), (1, 3));
        assert_eq!(read("a\nb", None, None).text, "a\nb");
        for text in ["one\r\ntwo\n\n", "a\nb", ""] {
            let window = whole(text.into()).unwrap();
            assert_eq!(window, read(text, None, None));
        }
        let empty = read("", None, Some(4));
        assert_eq!(
            (&*empty.text, empty.line_count, empty.page_count),
            ("", 0, 1)
        );
    }

    #[test]
    fn what_does_not_decode_or_has_a_nul_early_on_is_not_text() {
        let is_text = |bytes: &[u8]| {
            let is_text = pages_of(bytes, "").unwrap().is_some();
            assert_eq!(whole(bytes.into()).is_some(), is_text);
            is_text
        };
        assert!(is_text("héllo".as_bytes()) && is_text(b""));
        assert!(!is_text(&[0x89, b'P', b'N', b'G', b'\r', b'\n']));
        assert!(!is_text(b"ab\0cd"));
        assert!(!is_text(b"a\n\0"));
        let long = b"a\n".repeat(HEAD_BYTES);
        assert!(!is_text(&[&long[..], &[0xff]].concat()));
        assert!(is_text(&[&long[..], b"\0"].concat()));
    }

    #[test]
    fn a_long_file_is_paged_by_lines() {
        let count = MAX_FILE_LINES * 2 + 1;
        let long: String = (1..=count).map(|n| format!("{n}\n")).collect();
        let page = |page, line| {
            let page = read(&long, page, line);
            assert_eq!((page.page_count, page.line_count), (3, count));
            let first = page.first_line.to_string();
            assert_eq!(page.text.lines().next(), Some(&*first));
            (page.page, page.text.lines().count())
        };
        assert_eq!(page(None, None), (0, MAX_FILE_LINES));
        assert_eq!(page(Some(1), None), (1, MAX_FILE_LINES));
        assert_eq!(page(None, Some(MAX_FILE_LINES)), (0, MAX_FILE_LINES));
        assert_eq!(page(None, Some(MAX_FILE_LINES + 1)), (1, MAX_FILE_LINES));
        assert_eq!(page(None, Some(count)), (2, 1));
        // It has become shorter.
        assert_eq!(page(Some(9), None), (2, 1));
        assert_eq!(page(None, Some(count * 2)), (2, 1));
        // Together they're the file.
        let all: String = (0..3).map(|at| read(&long, Some(at), None).text).collect();
        assert_eq!(all, long);
        // The window gets them in one.
        let window = whole(long.clone().into()).unwrap();
        assert_eq!((window.page_count, window.line_count), (1, count));
        assert_eq!(window.text, long);
    }

    #[test]
    fn a_page_fits_in_a_message() {
        // Each is written as two.
        let quotes = "\"".repeat(MAX_BYTES / 8);
        let wide = format!("{quotes}\n").repeat(5);
        let first = read(&wide, None, None);
        assert_eq!((first.page_count, first.text.lines().count()), (2, 3));
        assert!(size(&first) < MAX_BYTES + 1000 && !first.is_cut);

        let one = format!("a\n{}\nb\n", "\u{1}".repeat(MAX_BYTES));
        let cut = read(&one, Some(1), None);
        assert!(cut.is_cut && size(&cut) < MAX_BYTES + 1000);
        assert!(cut.text.ends_with("\u{1}\n"));
        assert_eq!((cut.first_line, cut.page_count), (2, 3));
        assert!(!read(&one, Some(2), None).is_cut);
    }

    #[test]
    fn nothing_leads_out_of_the_checkout() {
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("key"), "").unwrap();
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        std::fs::create_dir(root.join("src")).unwrap();
        std::fs::write(root.join("src/a.ts"), "").unwrap();
        let rel = |path: &str| place_of(root, path).map(|place| place.rel);
        let whole = |path: &str| root.join(path).display().to_string();
        assert_eq!(rel("src/a.ts").unwrap(), "src/a.ts");
        assert_eq!(rel(&whole("src/a.ts")).unwrap(), "src/a.ts");
        assert_eq!(rel("src/../src/a.ts").unwrap(), "src/a.ts");
        for gone in ["src/b.ts", "lib/b.ts", &whole("lib/b.ts")] {
            assert_eq!(rel(gone).unwrap_err().code, ErrorCode::NotFound, "{gone}");
        }
        let key = outside.path().join("key").display().to_string();
        #[cfg(unix)]
        std::os::unix::fs::symlink(outside.path(), root.join("link")).unwrap();
        let mut outside = vec![&*key, "/no/such/file", "../key", "../no/such"];
        if cfg!(unix) {
            outside.push("link/key");
        }
        for path in outside {
            let code = rel(path).unwrap_err().code;
            assert_eq!(code, ErrorCode::InvalidParams, "{path}");
        }
        let folder = file_of(root, "src").err().unwrap();
        assert_eq!(folder.code, ErrorCode::InvalidParams);
        for path in ["", "..", "../a.ts", "src/../../a.ts", "/etc/passwd"] {
            assert!(inside(root, path).is_err(), "{path}");
        }
        assert_eq!(inside(root, &whole("lib/b.ts")).unwrap(), "lib/b.ts");
    }

    fn phone(access: Access) -> Caller {
        let id = "p1".into();
        Caller::Phone { id, access }
    }

    /// A project in a repository, with a folder of files and one that git
    /// ignores.
    fn project(t: &TestContext) -> (PathBuf, Value) {
        let root = temp_repo();
        std::fs::create_dir(root.join("src")).unwrap();
        std::fs::write(root.join("src/B.rs"), "fn b() {}\n").unwrap();
        std::fs::write(root.join("src/a.bin"), [0, 1]).unwrap();
        std::fs::write(root.join(".gitignore"), ".env\n").unwrap();
        std::fs::write(root.join(".env"), "KEY=1\n").unwrap();
        let id = db::ensure_project(t.ctx.db(), root.to_str().unwrap());
        (root, json!({ "projectId": id }))
    }

    async fn ask<M: Handle>(t: &TestContext, caller: &Caller, params: Value) -> Answer<M::Result> {
        let params = serde_json::from_value(params).unwrap();
        M::handle(&t.ctx, caller, params).await
    }

    #[tokio::test]
    async fn the_tree_is_listed_searched_and_marked() {
        let t = test_context();
        let (root, at) = project(&t);
        let list = |path: Value| {
            let params = json!({ "checkout": at, "path": path });
            ask::<FilesList>(&t, &Caller::Window, params)
        };
        let top = list(Value::Null).await.unwrap().entries;
        let top: Vec<_> = top.iter().map(|e| (&*e.name, e.is_dir)).collect();
        assert_eq!(top, [("src", true), (".env", false), (".gitignore", false)]);
        let src = list("src".into()).await.unwrap().entries;
        let src: Vec<_> = src.iter().map(|e| (&*e.name, e.cannot_open)).collect();
        assert_eq!(src, [("a.bin", true), ("B.rs", false)]);
        assert!(list("src/B.rs".into()).await.is_err());

        let find = json!({ "checkout": at, "query": "SRC b" });
        let found = ask::<FilesSearch>(&t, &Caller::Window, find).await.unwrap();
        assert!(!found.is_cut);
        let found: Vec<_> = found.files.iter().map(|f| &*f.path).collect();
        assert_eq!(found, ["src/a.bin", "src/B.rs"]);

        git(&root, &["add", "src"]);
        let changes = ask::<FilesChanges>(&t, &Caller::Window, json!({ "checkout": at }));
        let changes = changes.await.unwrap().files;
        let changes: Vec<_> = changes
            .iter()
            .map(|f| (&*f.path, f.change, f.is_ignored, f.is_staged))
            .collect();
        assert_eq!(
            changes,
            [
                (".env", None, true, false),
                (".gitignore", Some(FileChange::Untracked), false, false),
                ("src/B.rs", Some(FileChange::Added), false, true),
                ("src/a.bin", Some(FileChange::Added), false, true),
            ]
        );
    }

    #[test]
    fn a_search_says_when_there_is_more() {
        let folder = tempfile::tempdir().unwrap();
        for n in 0..=MAX_FOUND {
            std::fs::write(folder.path().join(format!("{n}.txt")), "").unwrap();
        }
        let found = search(folder.path(), "txt");
        assert_eq!((found.files.len(), found.is_cut), (MAX_FOUND, true));
        std::fs::remove_file(folder.path().join("0.txt")).unwrap();
        let found = search(folder.path(), "txt");
        assert_eq!((found.files.len(), found.is_cut), (MAX_FOUND, false));
    }

    /// The next page of a file is where the first one's read had it, until the
    /// file is written.
    #[tokio::test]
    async fn a_shown_file_s_pages_are_found_once() {
        let t = test_context();
        let (root, at) = project(&t);
        let looks = phone(Access::Read);
        let mut shown = follow(&t.ctx, looks.clone(), "checkout", at.clone());
        shown.next().await;
        let path = root.join("src/B.rs");
        std::fs::write(&path, "a\n".repeat(MAX_FILE_LINES + 1)).unwrap();
        let page = |page: usize| {
            let params = json!({ "checkout": at, "path": "src/B.rs", "page": page });
            ask::<FilesText>(&t, &looks, params)
        };
        let known = || {
            let shown = watch::shown(&t.ctx.state, &root).unwrap();
            let paged = shown.paged.lock().unwrap();
            paged.get(&path.canonicalize().unwrap()).cloned().unwrap()
        };
        let first = page(0).await.unwrap();
        assert_eq!(first.page_count, 2);
        let before = known();
        let next = page(1).await.unwrap();
        assert_eq!((&*next.text, next.version), ("a\n", first.version.clone()));
        assert!(Arc::ptr_eq(&before, &known()));

        std::fs::write(&path, "b\n").unwrap();
        let now = page(1).await.unwrap();
        assert_eq!((&*now.text, now.page_count), ("b\n", 1));
        assert_ne!(now.version, first.version);
    }

    #[tokio::test]
    async fn a_phone_that_may_only_look_does_not_see_what_git_ignores() {
        let t = test_context();
        let (root, at) = project(&t);
        #[cfg(unix)]
        std::os::unix::fs::symlink(root.join(".env"), root.join("link")).unwrap();
        let read = async |caller: &Caller, path: &str| {
            let params = json!({ "checkout": at, "path": path });
            let text = ask::<FilesText>(&t, caller, params.clone()).await;
            let bytes = ask::<FilesBytes>(&t, caller, params).await;
            assert_eq!(text.is_ok(), bytes.is_ok(), "{path}");
            text.map(|text| text.text).map_err(|e| e.code)
        };
        let looks = phone(Access::Read);
        assert_eq!(read(&looks, "src/B.rs").await.unwrap(), "fn b() {}\n");
        let mut closed = vec![".env", ".git/HEAD"];
        if cfg!(unix) {
            closed.push("link");
        }
        for path in closed {
            let refused = read(&looks, path).await;
            assert_eq!(refused, Err(ErrorCode::NotAllowed), "{path}");
        }
        for caller in [Caller::Window, phone(Access::ReadWrite)] {
            assert_eq!(read(&caller, ".env").await.unwrap(), "KEY=1\n");
        }
    }

    #[test]
    fn the_home_folder_is_only_for_the_window() {
        let t = test_context();
        let state = &t.ctx.state;
        let at = CheckoutRef::default();
        assert!(for_files(state, &Caller::Window, &at).is_ok());
        let refused = for_files(state, &phone(Access::ReadWrite), &at);
        assert_eq!(refused.unwrap_err().code, ErrorCode::NotAllowed);
    }

    #[tokio::test]
    async fn a_save_does_not_write_over_what_it_has_not_seen() {
        let t = test_context();
        let (root, at) = project(&t);
        let path = root.join("src/B.rs");
        let read = json!({ "checkout": at, "path": "src/B.rs" });
        let read = ask::<FilesText>(&t, &Caller::Window, read).await.unwrap();
        let save = async |text: &str, version: Option<&String>| {
            let params = json!({
                "checkout": at, "path": "src/B.rs", "text": text, "version": version,
            });
            let saved = ask::<FilesWrite>(&t, &Caller::Window, params).await;
            saved.unwrap()
        };
        let saved = save("one", Some(&read.version)).await;
        let WriteFileResult::Written { version } = saved else {
            panic!("{saved:?}");
        };
        // The next one goes on from there, and so on.
        let saved = save("three", Some(&version)).await;
        assert!(matches!(saved, WriteFileResult::Written { .. }));

        std::fs::write(&path, "an agent's").unwrap();
        let refused = save("mine", Some(&version)).await;
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "an agent's");
        let WriteFileResult::Changed { version: Some(now) } = refused else {
            panic!("{refused:?}");
        };
        let agreed = save("mine", Some(&now)).await;
        assert!(matches!(agreed, WriteFileResult::Written { .. }));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "mine");

        std::fs::remove_file(&path).unwrap();
        let refused = save("mine", Some(&now)).await;
        assert_eq!(refused, WriteFileResult::Changed { version: None });
        assert!(!path.exists());
        let agreed = save("mine", None).await;
        assert!(matches!(agreed, WriteFileResult::Written { .. }));
    }

    #[tokio::test]
    async fn a_file_is_written_where_it_is() {
        let t = test_context();
        let (root, at) = project(&t);
        let write = |path: &str| {
            let params = json!({ "checkout": at, "path": path, "text": "new" });
            ask::<FilesWrite>(&t, &Caller::Window, params)
        };
        let version = async || {
            let read = json!({ "checkout": at, "path": "src/B.rs" });
            let read = ask::<FilesText>(&t, &Caller::Window, read).await;
            read.unwrap().version
        };
        let before = version().await;
        write("src/B.rs").await.unwrap();
        let written = std::fs::read_to_string(root.join("src/B.rs")).unwrap();
        assert_eq!(written, "new");
        assert_ne!(before, version().await);
        assert!(write("../out").await.is_err());
        #[cfg(unix)]
        {
            let elsewhere = root.with_file_name("elsewhere");
            std::os::unix::fs::symlink(elsewhere, root.join("lost")).unwrap();
            assert_eq!(write("lost").await.unwrap_err().code, ErrorCode::NotFound);
        }
    }
}
