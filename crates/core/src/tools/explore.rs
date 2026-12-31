//! `explore`: any number of reads, searches and file lists, answered in one
//! call. It only reads, so it never asks. Beside the thread's own checkout it
//! reads the project's other ones and any commit; writing stays within the
//! thread's own. The native `grep` is one search of the same kind.

use super::fs_tools::record_touched_dir;
use super::terminal_tools::DEFAULT_TIMEOUT_SECS;
use super::{needs_project, DEFAULT_READ_LIMIT};
use crate::commands::{self, OUTSIDE_ROOT_ERROR};
use crate::platform::NoWindow;
use crate::state::{blocking, AppState};
use crate::thread::worktree::Worktrees;
use ignore::overrides::{Override, OverrideBuilder};
use ignore::WalkBuilder;
use regex::Regex;
use serde::{Deserialize, Deserializer};
use serde_json::{json, Value};
use std::io::{self, BufRead, BufReader, Write};
use std::ops::{ControlFlow, RangeInclusive};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

pub(crate) const EXPLORE: &str = "explore";

/// Most matches or files one request shows: Claude Code's Grep does the same
/// ("Defaults to 250 when unspecified", `GrepInput.head_limit` in the Claude
/// Agent SDK's `sdk-tools.d.ts`).
const MAX_FOUND: usize = 250;
/// Most characters of a line: OpenCode's `MAX_LINE_LENGTH` and Gemini CLI's
/// `MAX_LINE_LENGTH_TEXT_FILE`.
const MAX_LINE: usize = 2000;
/// Characters of a whole answer, unless the call asks for more, and the most
/// it can ask for: what Claude Code shows of a command's output
/// (`BASH_MAX_OUTPUT_LENGTH`, "default: 30000; maximum: 150000"), which is how
/// an agent would look around otherwise.
const DEFAULT_OUTPUT: usize = 30_000;
const MAX_OUTPUT: usize = 150_000;
/// The longest answer to expect, as headings and notes come on top of
/// `MAX_OUTPUT`. Claude Code puts an MCP tool's answer in a file from 50,000
/// characters on, unless the tool says that its answers get longer.
pub(crate) const MAX_ANSWER: usize = MAX_OUTPUT + 50_000;
/// How much of a file git looks at to tell whether it's text.
const HEAD_BYTES: usize = 8000;

pub(crate) fn explore_def() -> Value {
    json!({
        "name": EXPLORE,
        "description": format!("Look around the project: read files, search them and list them, any number of requests in one call, answered in order. Put everything you want to know into one call. All answers together have room for {DEFAULT_OUTPUT} characters, about 700 lines of code: to read more than that, set `max_output`, or read only the `ranges` you need. A request that fails says so without holding up the others. Files that .gitignore names are left out of searches and lists, but can be read. When an answer is cut, it says how much there is and how to get the rest. It only reads, and never needs approval."),
        "parameters": {
            "type": "object",
            "properties": {
                "requests": {
                    "type": "array",
                    "minItems": 1,
                    "items": {
                        "type": "object",
                        "properties": {
                            "action": {
                                "type": "string",
                                "enum": ["read", "search", "list"],
                                "description": "read: files, with line numbers. search: the lines that match `pattern`. list: the names of files, in all folders below."
                            },
                            "paths": { "type": "array", "items": { "type": "string" }, "description": "Relative to the project root. read: the files. search, list: the folders or files to look in; omit for the whole project." },
                            "ranges": { "type": "array", "items": { "type": "string" }, "description": format!("read: only these lines, e.g. [\"40-90\", \"200-\"]. Omit for the whole file. At most {DEFAULT_READ_LIMIT} lines are shown.") },
                            "pattern": { "type": "string", "description": "search: a regular expression, matched line by line. (?i) in front ignores case." },
                            "globs": { "type": "array", "items": { "type": "string" }, "description": "search, list: only files that match one of these, e.g. [\"*.rs\", \"src/**/*.{ts,tsx}\"]. With ! in front: not these." },
                            "context": { "type": "integer", "description": "search: how many lines to show around each match" },
                            "files_only": { "type": "boolean", "description": "search: only the files, with their number of matches" },
                            "offset": { "type": "integer", "description": format!("search, list: the first match or file to show, from 1. {MAX_FOUND} are shown at a time.") },
                            "rev": { "type": "string", "description": "Look at this git revision (branch, tag, commit, HEAD~2) instead of the files on disk" },
                            "worktree": { "type": "string", "description": "Look in this worktree of the project instead: its branch, folder name or path, or \"main checkout\"" }
                        },
                        "required": ["action"]
                    }
                },
                "max_output": { "type": "integer", "description": format!("How many characters all answers together may have. {DEFAULT_OUTPUT} if omitted, {MAX_OUTPUT} at most. Raise it to read several whole files, or a long one.") }
            },
            "required": ["requests"]
        }
    })
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Action {
    Read,
    Search,
    List,
}

#[derive(Clone, Debug, Deserialize)]
struct Request {
    action: Action,
    #[serde(default, alias = "path", deserialize_with = "one_or_many")]
    paths: Vec<String>,
    #[serde(default, deserialize_with = "one_or_many")]
    ranges: Vec<String>,
    pattern: Option<String>,
    #[serde(default, alias = "glob", deserialize_with = "one_or_many")]
    globs: Vec<String>,
    #[serde(default)]
    context: usize,
    #[serde(default)]
    files_only: bool,
    offset: Option<usize>,
    rev: Option<String>,
    worktree: Option<String>,
}

/// A list, or its only item as it is.
fn one_or_many<'de, D: Deserializer<'de>>(from: D) -> Result<Vec<String>, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged, expecting = "expected a list of strings")]
    enum Either {
        One(String),
        Many(Vec<String>),
    }
    Ok(match Option::<Either>::deserialize(from)? {
        None => Vec::new(),
        Some(Either::One(one)) => vec![one],
        Some(Either::Many(many)) => many,
    })
}

pub(super) async fn explore(
    state: &AppState,
    thread_id: &str,
    own_id: &str,
    args: &Value,
) -> Result<String, String> {
    let requests = args.get("requests").and_then(Value::as_array);
    let requests = requests
        .filter(|requests| !requests.is_empty())
        .ok_or("`requests` has to be a list with at least one request.")?
        .clone();
    let room = room(args)?;
    let place = Place::of(state, own_id)?;
    let (text, dirs) = blocking(move || Ok(place.answer(&requests, room))).await?;
    touched(state, thread_id, &dirs);
    Ok(text)
}

/// How many characters a call wants to see.
fn room(args: &Value) -> Result<usize, String> {
    match args.get("max_output") {
        None | Some(Value::Null) => Ok(DEFAULT_OUTPUT),
        Some(wanted) => match wanted.as_u64() {
            Some(wanted) if wanted > 0 => {
                Ok(usize::try_from(wanted).map_or(MAX_OUTPUT, |wanted| wanted.min(MAX_OUTPUT)))
            }
            _ => Err("`max_output` has to be a number of characters, from 1.".into()),
        },
    }
}

/// The native agent's `grep`: one search.
pub(super) async fn grep(
    state: &AppState,
    thread_id: &str,
    own_id: &str,
    args: &Value,
) -> Result<String, String> {
    let mut request = args.clone();
    request
        .as_object_mut()
        .ok_or("missing `pattern`")?
        .insert("action".into(), "search".into());
    let request: Request = serde_json::from_value(request).map_err(|e| e.to_string())?;
    let place = Place::of(state, own_id)?;
    let (text, dirs) = blocking(move || {
        let found = place.look(&request)?;
        Ok((found.show(DEFAULT_OUTPUT), place.dirs(&request)))
    })
    .await?;
    touched(state, thread_id, &dirs);
    Ok(text)
}

fn touched(state: &AppState, thread_id: &str, dirs: &[PathBuf]) {
    for dir in dirs {
        record_touched_dir(state, thread_id, dir);
    }
}

// ---- A call ------------------------------------------------------------------

/// Where a call looks, and until when.
struct Place {
    cwd: PathBuf,
    project_root: PathBuf,
    until: Instant,
}

impl Place {
    fn of(state: &AppState, thread_id: &str) -> Result<Self, String> {
        let root = commands::get_thread_root(state, thread_id)?;
        Ok(Self {
            cwd: root.cwd,
            project_root: root.project_root,
            until: Instant::now() + Duration::from_secs(DEFAULT_TIMEOUT_SECS),
        })
    }

    /// All of them, each under a heading, in about `room` characters, and the
    /// folders they looked in.
    fn answer(&self, requests: &[Value], room: usize) -> (String, Vec<PathBuf>) {
        let mut sections: Vec<(String, Result<Found, String>)> = Vec::new();
        let mut dirs = Vec::new();
        for (at, value) in requests.iter().enumerate() {
            let number = at + 1;
            let request: Request = match serde_json::from_value(value.clone()) {
                Ok(request) => request,
                Err(why) => {
                    sections.push((format!("## {number}."), Err(why.to_string())));
                    continue;
                }
            };
            dirs.extend(self.dirs(&request));
            for part in request.parts() {
                let heading = format!("## {number}. {}", part.title());
                sections.push((heading, self.look(&part)));
            }
        }
        let sizes = sections.iter().map(|(_, found)| match found {
            Ok(found) => found.size(),
            Err(_) => 0,
        });
        let sizes: Vec<usize> = sizes.collect();
        let wanted: usize = sizes.iter().sum();
        let shares = share(room, &sizes);
        let texts = sections.iter().zip(shares).map(|((heading, found), room)| {
            let text = match found {
                Ok(found) => found.show(room),
                Err(why) => format!("Error: {why}"),
            };
            format!("{heading}\n{text}")
        });
        let mut texts: Vec<String> = texts.collect();
        if wanted > room {
            let more = match room < MAX_OUTPUT {
                true => format!("`max_output` can go up to {MAX_OUTPUT}"),
                false => "that's the most: spread the rest over more calls".into(),
            };
            texts.push(format!(
                "[cut to {room} of {wanted} characters in all; {more}]"
            ));
        }
        (texts.join("\n\n"), dirs)
    }

    /// The folders of the thread's own checkout that `request` is about.
    fn dirs(&self, request: &Request) -> Vec<PathBuf> {
        if request.rev.is_some() || request.worktree.is_some() {
            return Vec::new();
        }
        let resolve = |path: &String| commands::resolve_within_root(&self.cwd, path).ok();
        let folder = |path: PathBuf| match path.is_dir() {
            true => Some(path),
            false => path.parent().map(Path::to_path_buf),
        };
        let paths = request.paths.iter().filter_map(resolve);
        paths.filter_map(folder).collect()
    }

    fn look(&self, request: &Request) -> Result<Found, String> {
        if self.is_late() {
            return Err(format!(
                "Not looked at: the call had used up its {DEFAULT_TIMEOUT_SECS} s."
            ));
        }
        let source = self.source(request)?;
        match request.action {
            Action::Read => self.read(&source, request),
            Action::Search => self.search(&source, request),
            Action::List => self.list(&source, request),
        }
    }

    fn is_late(&self) -> bool {
        Instant::now() >= self.until
    }

    fn source(&self, request: &Request) -> Result<Source, String> {
        let root = match &request.worktree {
            None => self.cwd.clone(),
            // Git would go by the folder the app runs in.
            Some(_) if self.project_root.as_os_str().is_empty() => {
                return Err(needs_project("worktrees"));
            }
            Some(name) => {
                let place = Worktrees::of(&self.project_root)?.find(name)?;
                place.worktree().unwrap_or(&self.project_root).to_path_buf()
            }
        };
        let root = root.canonicalize().map_err(|e| e.to_string())?;
        Ok(match &request.rev {
            None => Source::Folder(root),
            Some(rev) => Source::Commit {
                commit: commit(&root, rev)?,
                rev: rev.clone(),
                root,
            },
        })
    }

    fn read(&self, source: &Source, request: &Request) -> Result<Found, String> {
        let [path] = &request.paths[..] else {
            return Err("read needs `paths`: the files to read.".into());
        };
        let bytes = source.one(path)?;
        if is_binary(&bytes) {
            return Err(format!("{path} isn't text ({} bytes).", bytes.len()));
        }
        let text = String::from_utf8_lossy(&bytes);
        let lines: Vec<&str> = text.lines().collect();
        let count = lines.len();
        if count == 0 {
            return Ok(Found::nothing("(empty file)".into()));
        }
        let mut wanted: Vec<RangeInclusive<usize>> = Vec::new();
        let ranges = request.ranges.iter().flat_map(|range| range.split(','));
        for range in ranges {
            wanted.push(parse_range(range)?);
        }
        if wanted.is_empty() {
            wanted.push(1..=count);
        }
        let numbers: Vec<usize> = wanted
            .iter()
            .flat_map(|range| *range.start()..=(*range.end()).min(count))
            .collect();
        let is_partial = !request.ranges.is_empty();
        let shown = numbers.iter().take(DEFAULT_READ_LIMIT);
        let parts = shown.map(|n| format!("{n}\t{}", clip(lines[n - 1], 0)));
        Ok(Found {
            parts: parts.collect(),
            note: Box::new(move |shown| {
                let rest = as_ranges(&numbers[shown..]);
                if !rest.is_empty() {
                    let rest = rest.join("\", \"");
                    return format!(
                        "[cut: the file has {count} lines; for the rest, read `ranges` [\"{rest}\"]]"
                    );
                }
                match is_partial {
                    true => format!("[the file has {count} lines]"),
                    false => String::new(),
                }
            }),
        })
    }

    fn search(&self, source: &Source, request: &Request) -> Result<Found, String> {
        let pattern = request.pattern.as_deref();
        let pattern = pattern.ok_or("search needs a `pattern`.")?;
        let pattern = Regex::new(pattern).map_err(|e| e.to_string())?;
        let first = request.offset.unwrap_or(1).max(1);
        let window = first..first.saturating_add(MAX_FOUND);
        let (files, mut is_whole) = self.files(source, request)?;

        let mut parts = Vec::new();
        let (mut searched, mut matches, mut with_matches) = (0, 0, 0);
        source.each(&files, |file, bytes| {
            if self.is_late() {
                is_whole = false;
                return ControlFlow::Break(());
            }
            searched += 1;
            let Some(bytes) = bytes.filter(|bytes| !is_binary(bytes)) else {
                return ControlFlow::Continue(());
            };
            let text = String::from_utf8_lossy(&bytes);
            let lines: Vec<&str> = text.lines().collect();
            let hits: Vec<usize> = (0..lines.len())
                .filter(|at| pattern.is_match(lines[*at]))
                .collect();
            if hits.is_empty() {
                return ControlFlow::Continue(());
            }
            with_matches += 1;
            if request.files_only {
                if window.contains(&with_matches) {
                    parts.push(format!("{} ({})", file.name, hits.len()));
                }
            } else {
                let is_shown = |nth: &usize| window.contains(&(matches + nth + 1));
                let shown: Vec<usize> = (0..hits.len()).filter(is_shown).collect();
                if let (Some(from), Some(to)) = (shown.first(), shown.last()) {
                    let hits = &hits[*from..=*to];
                    parts.extend(excerpts(
                        &file.name,
                        &lines,
                        hits,
                        request.context,
                        &pattern,
                    ));
                }
            }
            matches += hits.len();
            ControlFlow::Continue(())
        })?;

        let mut looked = format!("{} searched", counted(searched, "file"));
        if !is_whole {
            looked.push_str(&format!(
                ", then stopped after {DEFAULT_TIMEOUT_SECS} s: narrow it down with `paths` or `globs`"
            ));
        }
        if matches == 0 {
            return Ok(Found::nothing(match searched {
                0 if is_whole => "No files to search there.".into(),
                _ => format!("No matches ({looked})."),
            }));
        }
        let (total, what) = match request.files_only {
            true => (with_matches, "file"),
            false => (matches, "match"),
        };
        let files = counted(with_matches, "file");
        let whole = match request.files_only {
            true => format!("{files} with {}, {looked}", counted(matches, "match")),
            false => format!("{} in {files}, {looked}", counted(matches, "match")),
        };
        Ok(Found::window(parts, first, total, what, whole))
    }

    fn list(&self, source: &Source, request: &Request) -> Result<Found, String> {
        let (files, is_whole) = self.files(source, request)?;
        let mut whole = counted(files.len(), "file");
        if !is_whole {
            whole.push_str(&format!(
                ", then stopped after {DEFAULT_TIMEOUT_SECS} s: narrow it down with `paths`"
            ));
        }
        if files.is_empty() {
            return Ok(Found::nothing(match is_whole {
                true => "No files there.".into(),
                false => format!("[{whole}]"),
            }));
        }
        let first = request.offset.unwrap_or(1).max(1);
        let shown = files.iter().skip(first - 1).take(MAX_FOUND);
        let parts = shown.map(|file| file.name.clone()).collect();
        Ok(Found::window(parts, first, files.len(), "file", whole))
    }

    /// The files `request` looks in, by name, and whether that's all of them.
    fn files(&self, source: &Source, request: &Request) -> Result<(Vec<File>, bool), String> {
        let globs = Globs::new(&request.globs)?;
        let (mut files, is_whole) = source.files(&request.paths, || self.is_late())?;
        files.retain(|file| globs.allow(&file.name));
        files.sort_by(|a, b| a.name.cmp(&b.name));
        files.dedup_by(|a, b| a.name == b.name);
        Ok((files, is_whole))
    }
}

impl Request {
    /// One for each file to read; any other as it is.
    fn parts(&self) -> Vec<Self> {
        if !matches!(self.action, Action::Read) || self.paths.len() < 2 {
            return vec![self.clone()];
        }
        let one = |path: &String| Self {
            paths: vec![path.clone()],
            ..self.clone()
        };
        self.paths.iter().map(one).collect()
    }

    fn title(&self) -> String {
        let paths = self.paths.join(", ");
        let mut title = match self.action {
            Action::Read => format!("read {paths}"),
            Action::Search => format!("search `{}`", self.pattern.as_deref().unwrap_or_default()),
            Action::List => "list".into(),
        };
        if !matches!(self.action, Action::Read) {
            if !paths.is_empty() {
                title.push_str(&format!(" in {paths}"));
            }
            if !self.globs.is_empty() {
                title.push_str(&format!(" ({})", self.globs.join(", ")));
            }
        }
        if let Some(rev) = &self.rev {
            title.push_str(&format!(" at {rev}"));
        }
        if let Some(worktree) = &self.worktree {
            title.push_str(&format!(" in worktree {worktree}"));
        }
        title
    }
}

// ---- What was found ----------------------------------------------------------

/// What a request found, as much of it as one may show.
struct Found {
    /// Shown one below the other, for as long as there's room.
    parts: Vec<String>,
    /// What to say below them, by how many of them are shown.
    note: Box<dyn Fn(usize) -> String>,
}

impl Found {
    fn nothing(text: String) -> Self {
        Self {
            parts: Vec::new(),
            note: Box::new(move |_| text.clone()),
        }
    }

    /// `parts` are the ones from `first` of `total`.
    fn window(
        parts: Vec<String>,
        first: usize,
        total: usize,
        what: &'static str,
        whole: String,
    ) -> Self {
        let note = move |shown: usize| {
            if first > total {
                return format!("[nothing from {first} on: {whole}]");
            }
            let last = first + shown - 1;
            if first == 1 && last == total {
                return format!("[{whole}]");
            }
            let mut note = format!("[{what} {first}-{last} of {total}: {whole}");
            if last < total {
                note.push_str(&format!("; for more, `offset`: {}", last + 1));
            }
            note + "]"
        };
        Self {
            parts,
            note: Box::new(note),
        }
    }

    fn size(&self) -> usize {
        self.parts.iter().map(|part| part.chars().count() + 1).sum()
    }

    /// In about `room` characters. The first part is always there, so that
    /// asking for the rest gets somewhere.
    fn show(&self, room: usize) -> String {
        let mut left = room;
        let mut shown: Vec<String> = Vec::new();
        for part in &self.parts {
            let size = part.chars().count() + 1;
            if size > left {
                if shown.is_empty() {
                    let start: String = part.chars().take(left).collect();
                    shown.push(format!("{start}… [cut]"));
                }
                break;
            }
            left -= size;
            shown.push(part.clone());
        }
        let note = (self.note)(shown.len());
        if !note.is_empty() {
            shown.push(note);
        }
        shown.join("\n")
    }
}

/// How much of `room` each of `sizes` gets: what it needs, or else an equal
/// part of what the smaller ones leave.
fn share(room: usize, sizes: &[usize]) -> Vec<usize> {
    let mut by_size: Vec<usize> = (0..sizes.len()).collect();
    by_size.sort_by_key(|at| sizes[*at]);
    let mut shares = vec![0; sizes.len()];
    let mut left = room;
    for (done, at) in by_size.into_iter().enumerate() {
        shares[at] = sizes[at].min(left / (sizes.len() - done));
        left -= shares[at];
    }
    shares
}

/// The lines at `hits`, each with the `context` lines around it that the one
/// before doesn't have.
fn excerpts(
    name: &str,
    lines: &[&str],
    hits: &[usize],
    context: usize,
    pattern: &Regex,
) -> Vec<String> {
    let mut parts = Vec::new();
    // The first line that isn't there yet.
    let mut next = 0;
    for (nth, hit) in hits.iter().enumerate() {
        let mut part = Vec::new();
        if nth == 0 {
            part.push(name.to_string());
        }
        let from = hit.saturating_sub(context).max(next);
        if context > 0 && nth > 0 && from > next {
            part.push("--".into());
        }
        let end = hit
            .saturating_add(context)
            .saturating_add(1)
            .min(lines.len());
        let end = hits
            .get(nth + 1)
            .map_or(end, |following| end.min(*following));
        for (at, line) in lines.iter().enumerate().take(end).skip(from) {
            let found = pattern.find(line);
            let mark = if found.is_some() { ':' } else { '-' };
            let line = clip(line, found.map_or(0, |found| found.start()));
            part.push(format!("{}{mark} {line}", at + 1));
        }
        next = end;
        parts.push(part.join("\n"));
    }
    parts
}

/// `line`, or the part of it around byte `at` if it's too long to show.
fn clip(line: &str, at: usize) -> String {
    let length = line.chars().count();
    if length <= MAX_LINE {
        return line.into();
    }
    let before = line[..at].chars().count();
    let from = before.saturating_sub(MAX_LINE / 2).min(length - MAX_LINE);
    let part: String = line.chars().skip(from).take(MAX_LINE).collect();
    let to = from + MAX_LINE;
    format!("{part} [characters {}-{to} of {length}]", from + 1)
}

fn counted(count: usize, what: &str) -> String {
    match (count, what) {
        (1, _) => format!("1 {what}"),
        (_, "match") => format!("{count} matches"),
        _ => format!("{count} {what}s"),
    }
}

/// "40-90", "40", "200-".
fn parse_range(range: &str) -> Result<RangeInclusive<usize>, String> {
    let wrong =
        || format!("`{range}` isn't a range of lines, such as \"40-90\", \"40\" or \"200-\".");
    let number = |text: &str| text.trim().parse::<usize>().ok().filter(|n| *n > 0);
    let (from, to) = match range.split_once('-') {
        None => (number(range), number(range)),
        Some((from, to)) if to.trim().is_empty() => (number(from), Some(usize::MAX)),
        Some((from, to)) => (number(from), number(to)),
    };
    match (from, to) {
        (Some(from), Some(to)) if from <= to => Ok(from..=to),
        _ => Err(wrong()),
    }
}

/// `numbers` as `ranges` has them.
fn as_ranges(numbers: &[usize]) -> Vec<String> {
    let runs = numbers.chunk_by(|a, b| a + 1 == *b);
    let range = |run: &[usize]| match (run[0], run[run.len() - 1]) {
        (from, to) if from == to => from.to_string(),
        (from, to) => format!("{from}-{to}"),
    };
    runs.map(range).collect()
}

fn is_binary(bytes: &[u8]) -> bool {
    bytes[..bytes.len().min(HEAD_BYTES)].contains(&0)
}

// ---- Files -------------------------------------------------------------------

/// `globs` of a request. They only ever leave files out: ripgrep's `--glob`
/// also brings back what `.gitignore` names, which nobody asks for by "*.js".
struct Globs(Override);

impl Globs {
    fn new(globs: &[String]) -> Result<Self, String> {
        let mut builder = OverrideBuilder::new(".");
        for glob in globs {
            let (not, glob) = match glob.strip_prefix('!') {
                Some(glob) => ("!", glob),
                None => ("", &glob[..]),
            };
            let glob = glob.strip_prefix("./").unwrap_or(glob);
            builder
                .add(&format!("{not}{glob}"))
                .map_err(|e| e.to_string())?;
        }
        Ok(Self(builder.build().map_err(|e| e.to_string())?))
    }

    fn allow(&self, name: &str) -> bool {
        let path = Path::new(name);
        let is_out = |folder: &Path| self.0.matched(folder, true).is_ignore();
        let mut folders = path.ancestors().skip(1);
        !self.0.matched(path, false).is_ignore()
            && !folders.any(|folder| folder != Path::new("") && is_out(folder))
    }
}

struct File {
    /// Relative to the checkout.
    name: String,
    at: At,
}

enum At {
    Path(PathBuf),
    /// Git's name for the contents.
    Blob(String),
}

/// What a request looks at.
enum Source {
    /// A checkout, as it's on disk.
    Folder(PathBuf),
    Commit {
        root: PathBuf,
        commit: String,
        /// As the agent called it.
        rev: String,
    },
}

impl Source {
    /// The contents of the file at `path`.
    fn one(&self, path: &str) -> Result<Vec<u8>, String> {
        match self {
            Self::Folder(root) => {
                let file = resolve(root, path)?;
                if file.is_dir() {
                    return Err(format!("{path} is a folder: `list` shows its files."));
                }
                // Anything else, a pipe for one, may never end.
                if !file.is_file() {
                    return Err(format!("{path} isn't a regular file."));
                }
                std::fs::read(file).map_err(|e| format!("{path}: {e}"))
            }
            Self::Commit { root, commit, rev } => {
                let name = lexical(root, path)?;
                let files = tree(root, commit)?;
                let Some(file) = files.into_iter().find(|file| file.name == name) else {
                    return Err(format!("There's no file {path} at {rev}."));
                };
                let mut contents = None;
                self.each(&[file], |_, bytes| {
                    contents = bytes;
                    ControlFlow::Break(())
                })?;
                contents.ok_or_else(|| format!("git has no contents for {path} at {rev}."))
            }
        }
    }

    /// The files at and below `paths`, or all of them, in no order. `false`: it
    /// was too late (`is_late`) for some.
    fn files(
        &self,
        paths: &[String],
        is_late: impl Fn() -> bool,
    ) -> Result<(Vec<File>, bool), String> {
        let everything = [".".to_string()];
        let paths = if paths.is_empty() { &everything } else { paths };
        let mut found = Vec::new();
        match self {
            Self::Folder(root) => {
                for path in paths {
                    let start = resolve(root, path)?;
                    let is_git = |entry: &ignore::DirEntry| entry.file_name() == ".git";
                    let walk = WalkBuilder::new(start)
                        .hidden(false)
                        .filter_entry(move |entry| !is_git(entry))
                        .build();
                    for entry in walk.flatten() {
                        if is_late() {
                            return Ok((found, false));
                        }
                        if entry.file_type().is_some_and(|kind| kind.is_file()) {
                            let name = entry.path().strip_prefix(root).unwrap_or(entry.path());
                            found.push(File {
                                name: name.to_string_lossy().replace('\\', "/"),
                                at: At::Path(entry.into_path()),
                            });
                        }
                    }
                }
            }
            Self::Commit { root, commit, rev } => {
                let mut all = tree(root, commit)?;
                for path in paths {
                    let name = lexical(root, path)?;
                    let is_in = |file: &mut File| Path::new(&file.name).starts_with(&name);
                    let before = found.len();
                    found.extend(all.extract_if(.., is_in));
                    // Another of `paths` may have had them.
                    let is_known = |file: &File| Path::new(&file.name).starts_with(&name);
                    if found.len() == before && !name.is_empty() && !found.iter().any(is_known) {
                        return Err(format!("There's no {path} at {rev}."));
                    }
                }
            }
        }
        Ok((found, true))
    }

    /// Gives `take` the contents of each of `files`, in order. `None`: they
    /// couldn't be read.
    fn each(
        &self,
        files: &[File],
        mut take: impl FnMut(&File, Option<Vec<u8>>) -> ControlFlow<()>,
    ) -> Result<(), String> {
        let Self::Commit { root, .. } = self else {
            for file in files {
                let At::Path(path) = &file.at else { continue };
                if take(file, std::fs::read(path).ok()).is_break() {
                    break;
                }
            }
            return Ok(());
        };
        let ids = files.iter().filter_map(|file| match &file.at {
            At::Blob(id) => Some(format!("{id}\n")),
            At::Path(_) => None,
        });
        let ids: String = ids.collect();
        let failed = |e: io::Error| format!("failed to run git: {e}");
        let mut git = git(root)
            .args(["cat-file", "--batch"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(failed)?;
        // Of its own: git answers the first before it has read them all.
        let stdin = git.stdin.take();
        let asking = std::thread::spawn(move || {
            // It fails once git is stopped early, below.
            let _ = stdin.map(|mut stdin| stdin.write_all(ids.as_bytes()));
        });
        let mut answers = BufReader::new(git.stdout.take().expect("piped"));
        let mut result = Ok(());
        for file in files {
            match blob(&mut answers) {
                Ok(bytes) => {
                    if take(file, bytes).is_break() {
                        break;
                    }
                }
                Err(e) => {
                    result = Err(failed(e));
                    break;
                }
            }
        }
        let _ = git.kill();
        let _ = git.wait();
        let _ = asking.join();
        result
    }
}

/// The next answer of `git cat-file --batch`. `None`: it doesn't have that one.
fn blob(from: &mut impl BufRead) -> io::Result<Option<Vec<u8>>> {
    let mut head = String::new();
    if from.read_line(&mut head)? == 0 {
        return Err(io::ErrorKind::UnexpectedEof.into());
    }
    // "<id> blob <size>", or "<id> missing".
    let mut words = head.split_whitespace().skip(1);
    let (Some("blob"), Some(size)) = (words.next(), words.next()) else {
        return Ok(None);
    };
    let size = size.parse().map_err(io::Error::other)?;
    let mut bytes = vec![0; size];
    from.read_exact(&mut bytes)?;
    from.read_exact(&mut [0])?;
    Ok(Some(bytes))
}

fn resolve(root: &Path, path: &str) -> Result<PathBuf, String> {
    let found = commands::resolve_within_root(root, path).map_err(|e| format!("{path}: {e}"))?;
    match found.exists() {
        true => Ok(found),
        false => Err(format!("There's no {path}.")),
    }
}

/// `path` as git has it, relative to `root`: a commit has no files on disk to
/// go by.
fn lexical(root: &Path, path: &str) -> Result<String, String> {
    let outside = || format!("{path}: {OUTSIDE_ROOT_ERROR}");
    let given = Path::new(path);
    let within = match given.is_absolute() {
        true => given.strip_prefix(root).map_err(|_| outside())?,
        false => given,
    };
    let mut names: Vec<String> = Vec::new();
    for part in within.components() {
        match part {
            Component::Normal(name) => names.push(name.to_string_lossy().into()),
            Component::CurDir => {}
            Component::ParentDir if names.pop().is_some() => {}
            _ => return Err(outside()),
        }
    }
    Ok(names.join("/"))
}

fn git(root: &Path) -> Command {
    let mut git = Command::new("git");
    git.no_window().arg("-C").arg(root);
    git
}

fn said(git: &mut Command) -> Result<Vec<u8>, String> {
    let out = git
        .output()
        .map_err(|e| format!("failed to run git: {e}"))?;
    match out.status.success() {
        true => Ok(out.stdout),
        false => Err(String::from_utf8_lossy(&out.stderr).trim().into()),
    }
}

fn commit(root: &Path, rev: &str) -> Result<String, String> {
    let wanted = format!("{rev}^{{commit}}");
    let args = ["rev-parse", "--verify", "--end-of-options", &wanted];
    let id = said(git(root).args(args)).map_err(|why| format!("No revision `{rev}`: {why}"))?;
    Ok(String::from_utf8_lossy(&id).trim().into())
}

/// The files of `commit` in `root`, which may be a folder of the repository.
/// No links or submodules: what they'd lead to isn't in it.
fn tree(root: &Path, commit: &str) -> Result<Vec<File>, String> {
    let list = said(git(root).args(["ls-tree", "-r", "-z", commit]))?;
    let list = String::from_utf8_lossy(&list);
    // "<mode> <type> <id>\t<path>"
    let file = |entry: &str| {
        let (head, name) = entry.split_once('\t')?;
        let mut head = head.split(' ');
        let (mode, kind, id) = (head.next()?, head.next()?, head.next()?);
        (kind == "blob" && mode != "120000").then(|| File {
            name: name.into(),
            at: At::Blob(id.into()),
        })
    };
    Ok(list.split('\0').filter_map(file).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::ThreadRoot;
    use crate::test_support::{git, temp_repo};

    /// A repository with a commit of `src/lib.rs`, `src/ui/app.ts` and
    /// `.gitignore`, which names `out/`.
    fn repo() -> Place {
        let root = temp_repo();
        for folder in ["src/ui", "out"] {
            std::fs::create_dir_all(root.join(folder)).unwrap();
        }
        let lib = "fn one() {}\n// two\nfn three() {}\n\n\n\nfn seven() {}\n";
        write(&root, "src/lib.rs", lib);
        write(&root, "src/ui/app.ts", "// fn in a comment\n");
        write(&root, "out/made.rs", "fn made() {}\n");
        write(&root, ".gitignore", "out/\n");
        git(&root, &["add", "."]);
        git(&root, &["commit", "-qm", "files"]);
        Place {
            cwd: root.clone(),
            project_root: root,
            until: Instant::now() + Duration::from_secs(60),
        }
    }

    fn write(root: &Path, name: &str, text: &str) {
        std::fs::write(root.join(name), text).unwrap();
    }

    fn ask(place: &Place, requests: Value) -> String {
        place.answer(requests.as_array().unwrap(), DEFAULT_OUTPUT).0
    }

    #[test]
    fn answers_all_in_order_and_a_bad_one_holds_up_none() {
        let place = repo();
        let said = ask(
            &place,
            json!([
                { "action": "read", "paths": ["src/lib.rs"], "ranges": ["2-3", "7-"] },
                { "action": "read", "paths": ["src/gone.rs", "src/ui/app.ts"] },
                { "action": "search", "pattern": "fn (" },
                { "action": "look" },
                { "action": "search", "pattern": "fn t", "paths": ["src"] },
                { "action": "search", "pattern": "nowhere", "paths": ["src"] },
                { "action": "list", "paths": ["src"] },
                { "action": "read", "paths": ["../x"] },
            ]),
        );
        let sections: Vec<&str> = said.split("\n\n## ").collect();
        assert_eq!(
            sections[0],
            "## 1. read src/lib.rs\n2\t// two\n3\tfn three() {}\n7\tfn seven() {}\n[the file has 7 lines]"
        );
        assert_eq!(
            sections[1],
            "2. read src/gone.rs\nError: There's no src/gone.rs."
        );
        assert_eq!(sections[2], "2. read src/ui/app.ts\n1\t// fn in a comment");
        assert!(sections[3].starts_with("3. search `fn (`\nError: regex parse error"));
        assert!(sections[4].starts_with("4.\nError: unknown variant `look`"));
        assert_eq!(
            sections[5],
            "5. search `fn t` in src\nsrc/lib.rs\n3: fn three() {}\n[1 match in 1 file, 2 files searched]"
        );
        assert_eq!(
            sections[6],
            "6. search `nowhere` in src\nNo matches (2 files searched)."
        );
        assert_eq!(
            sections[7],
            "7. list in src\nsrc/lib.rs\nsrc/ui/app.ts\n[2 files]"
        );
        assert!(sections[8].starts_with("8. read ../x\nError: ../x: "));
    }

    #[test]
    fn shows_lines_around_matches_once() {
        let place = repo();
        let said = ask(
            &place,
            json!([{ "action": "search", "pattern": "^fn", "paths": ["src/lib.rs"], "context": 1 }]),
        );
        assert_eq!(
            said,
            "## 1. search `^fn` in src/lib.rs\nsrc/lib.rs\n1: fn one() {}\n2- // two\n3: fn three() {}\n4- \n--\n6- \n7: fn seven() {}\n[3 matches in 1 file, 1 file searched]"
        );
    }

    #[test]
    fn globs_narrow_and_never_bring_back_ignored_files() {
        let place = repo();
        let list = |globs: Value| ask(&place, json!([{ "action": "list", "globs": globs }]));
        assert!(list(json!(["*.rs"])).ends_with("\nsrc/lib.rs\n[1 file]"));
        assert!(list(json!(["src/**/*.{ts,tsx}"])).ends_with("\nsrc/ui/app.ts\n[1 file]"));
        let rest = list(json!(["!./src/ui", "!README*"]));
        assert!(rest.contains("\n.gitignore\n"), "{rest}");
        assert!(rest.contains("src/lib.rs") && !rest.contains("app.ts"));
        assert!(list(json!(["*.py"])).ends_with("\nNo files there."));

        let none = json!([{ "action": "search", "pattern": "fn", "globs": "*.py" }]);
        assert!(ask(&place, none).ends_with("\nNo files to search there."));
        // Asked for by name, it's there.
        let made = json!([{ "action": "read", "path": "out/made.rs" }]);
        assert!(ask(&place, made).ends_with("1\tfn made() {}"));
    }

    #[test]
    fn says_what_it_cut_and_how_to_go_on() {
        let place = repo();
        let lines: String = (1..=2500).map(|n| format!("line {n}\n")).collect();
        write(&place.cwd, "long.txt", &lines);

        let read = json!([{ "action": "read", "paths": ["long.txt"] }]);
        let said = ask(&place, read);
        assert!(said.contains("\n2000\tline 2000\n"));
        assert!(said.ends_with(
            "[cut: the file has 2500 lines; for the rest, read `ranges` [\"2001-2500\"]]"
        ));

        let search = |more: Value| {
            let mut request =
                json!({ "action": "search", "pattern": "line", "paths": ["long.txt"] });
            for (key, value) in more.as_object().unwrap() {
                request[key] = value.clone();
            }
            ask(&place, json!([request]))
        };
        let said = search(json!({}));
        assert!(said.ends_with(
            "\n250: line 250\n[match 1-250 of 2500: 2500 matches in 1 file, 1 file searched; for more, `offset`: 251]"
        ));
        let said = search(json!({ "offset": 2400 }));
        assert!(said.contains("long.txt\n2400: line 2400\n"));
        assert!(said.contains("[match 2400-2500 of 2500: ") && !said.contains("for more"));
        assert!(search(json!({ "offset": 9000 })).contains("[nothing from 9000 on: 2500 matches"));
        assert!(search(json!({ "files_only": true }))
            .ends_with("\nlong.txt (2500)\n[1 file with 2500 matches, 1 file searched]"));
    }

    #[test]
    fn a_long_answer_leaves_room_for_the_others() {
        let place = repo();
        write(
            &place.cwd,
            "wide.txt",
            &format!("{}\n", "x".repeat(99)).repeat(900),
        );
        write(
            &place.cwd,
            "one.txt",
            &format!("{}needle{}", "a".repeat(5000), "b".repeat(5000)),
        );
        let wide = json!({ "action": "read", "paths": ["wide.txt"] });
        let small = json!({ "action": "read", "paths": ["src/lib.rs"] });
        let found = json!({ "action": "search", "pattern": "needle", "paths": ["one.txt"] });
        let said = ask(&place, json!([wide, small, wide, found]));
        assert!(said.chars().count() < DEFAULT_OUTPUT + 1000);
        assert!(said.contains("7\tfn seven() {}"));
        assert_eq!(said.matches("[cut: the file has 900 lines").count(), 2);
        assert!(said.contains("aneedleb") && said.contains(" of 10006]"));
        assert_eq!(share(100, &[10, 500, 0, 80]), [10, 45, 0, 45]);
    }

    #[test]
    fn a_call_can_ask_for_more() {
        let place = repo();
        let line = format!("{}\n", "x".repeat(99));
        write(&place.cwd, "wide.txt", &line.repeat(900));
        let ask = |files: usize, args: Value| {
            let request = json!({ "action": "read", "paths": vec!["wide.txt"; files] });
            place.answer(&[request], room(&args).unwrap()).0
        };

        let said = ask(1, json!({}));
        assert!(said.contains("[cut: the file has 900 lines"));
        assert!(
            said.ends_with(
                "[cut to 30000 of 93492 characters in all; `max_output` can go up to 150000]"
            ),
            "{}",
            &said[said.len() - 200..]
        );
        let said = ask(1, json!({ "max_output": 100_000 }));
        assert!(!said.contains("[cut") && said.contains("\n900\tx"));
        let said = ask(4, json!({ "max_output": 9_000_000 }));
        assert!(said.ends_with("that's the most: spread the rest over more calls]"));
        assert!(said.chars().count() < MAX_ANSWER);

        assert!(room(&json!({ "max_output": 0 })).is_err());
        assert!(room(&json!({ "max_output": "all" })).is_err());
    }

    #[test]
    fn looks_at_a_revision() {
        let place = repo();
        git(&place.cwd, &["rm", "-q", "src/ui/app.ts"]);
        write(&place.cwd, "src/lib.rs", "fn changed() {}\n");
        git(&place.cwd, &["commit", "-qam", "change"]);
        let said = ask(
            &place,
            json!([
                { "action": "read", "paths": ["src/lib.rs"], "ranges": ["1"], "rev": "HEAD~1" },
                { "action": "search", "pattern": "fn", "paths": ["src"], "rev": "HEAD~1" },
                { "action": "list", "paths": ["./src/ui/"], "rev": "HEAD~1" },
                { "action": "list", "paths": ["src/ui"], "rev": "HEAD" },
                { "action": "read", "paths": ["src/ui/app.ts"], "rev": "HEAD" },
                { "action": "list", "rev": "nope" },
                { "action": "list", "rev": "--all" },
                { "action": "read", "paths": ["../x"], "rev": "HEAD" },
            ]),
        );
        let sections: Vec<&str> = said.split("\n\n## ").collect();
        assert!(sections[0].starts_with("## 1. read src/lib.rs at HEAD~1\n1\tfn one() {}\n"));
        assert!(sections[1].ends_with("[4 matches in 2 files, 2 files searched]"));
        assert!(sections[2].ends_with("\nsrc/ui/app.ts\n[1 file]"));
        assert!(sections[3].ends_with("\nError: There's no src/ui at HEAD."));
        assert!(sections[4].ends_with("\nError: There's no file src/ui/app.ts at HEAD."));
        assert!(sections[5].contains("\nError: No revision `nope`: "));
        assert!(sections[6].contains("\nError: No revision `--all`: "));
        assert!(sections[7].contains(OUTSIDE_ROOT_ERROR));
    }

    #[test]
    fn looks_in_the_projects_other_worktrees_only() {
        let mut place = repo();
        let other = place.cwd.with_file_name("other");
        let path = other.to_str().unwrap();
        git(&place.cwd, &["worktree", "add", "-qb", "side", path]);
        write(&other, "only.txt", "here\n");
        let read = |worktree: &str, path: &str| json!([{ "action": "read", "paths": [path], "worktree": worktree }]);
        for name in ["side", "other", path] {
            assert!(ask(&place, read(name, "only.txt")).ends_with("1\there"));
        }
        let up = ask(&place, read("side", "../repo/src/lib.rs"));
        assert!(up.contains(OUTSIDE_ROOT_ERROR), "{up}");
        assert!(ask(&place, read("/", "etc/passwd")).contains("Error: No worktree"));

        place.project_root = PathBuf::new();
        assert!(ask(&place, read("side", "only.txt")).contains("isn't in a project"));
        place.project_root = place.cwd.clone();

        // From there, the main one.
        place.cwd = other;
        assert!(ask(&place, read("main checkout", "src/ui/app.ts")).contains("1\t// fn"));
    }

    #[test]
    fn a_link_leads_nowhere_and_binary_files_are_told() {
        let place = repo();
        write(&place.cwd, "raw.bin", "fn\0");
        #[cfg(unix)]
        {
            let link = place.cwd.join("link");
            std::os::unix::fs::symlink("/etc/hostname", link).unwrap();
            let said = ask(&place, json!([{ "action": "read", "paths": ["link"] }]));
            assert!(said.contains(OUTSIDE_ROOT_ERROR));
        }
        let said = ask(&place, json!([{ "action": "read", "paths": ["raw.bin"] }]));
        assert!(said.ends_with("Error: raw.bin isn't text (3 bytes)."));
        let said = ask(
            &place,
            json!([{ "action": "search", "pattern": "fn", "paths": ["raw.bin"] }]),
        );
        assert!(said.ends_with("No matches (1 file searched)."));
    }

    #[test]
    fn stops_when_its_time_is_up() {
        let mut place = repo();
        place.until = Instant::now();
        let said = ask(&place, json!([{ "action": "list" }]));
        assert!(said.contains("Error: Not looked at"), "{said}");
    }

    #[tokio::test]
    async fn needs_no_approval_and_grep_is_a_search() {
        let place = repo();
        let t = crate::app_context::tests::test_context();
        let state = &t.ctx.state;
        let id = "t".to_string();
        let root = ThreadRoot {
            project_root: place.cwd.clone(),
            cwd: place.cwd.clone(),
        };
        state.thread_roots.lock().unwrap().insert(id.clone(), root);
        let args = json!({ "requests": [{ "action": "read", "paths": ["src/lib.rs"] }] });
        let said = explore(state, &id, &id, &args).await.unwrap();
        assert!(said.contains("1\tfn one() {}"));
        let dirs = state.touched_dirs.lock().unwrap().get(&id).cloned();
        assert!(dirs.unwrap().contains(&place.cwd.join("src")));

        let args = json!({ "pattern": "fn", "path": "src/ui" });
        let said = grep(state, &id, &id, &args).await.unwrap();
        assert!(said.starts_with("src/ui/app.ts\n1: // fn in a comment\n[1 match"));
        let wrong = grep(state, &id, &id, &json!({ "pattern": "(" })).await;
        assert!(wrong.is_err());
    }
}
