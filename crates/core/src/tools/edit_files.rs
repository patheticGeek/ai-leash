//! `edit_files`: many edits across files in one call. Every edit is checked
//! first, on the files as they'd be by then, and nothing is written unless all
//! of them fit (`plan`). It only edits: running a check afterwards is the
//! agent's to do. The native agent has it beside `edit_file` and `write_file`,
//! which a small local model gets right more easily.

use super::{fs_tools::record_touched_dir, request_permission, PermissionKind, ToolOutput};
use crate::app_context::AppContext;
use crate::commands::OUTSIDE_ROOT_ERROR;
use crate::db;
use crate::state::{blocking, AppState};
use crate::thread_context::BackendKind;
use ai_leash_protocol::transcript::ItemId;
use serde::Deserialize;
use serde_json::{json, Value};
use similar::{ChangeTag, TextDiff};
use std::collections::HashMap;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

pub(crate) const EDIT_FILES: &str = "edit_files";

pub(crate) fn edit_files_def() -> Value {
    json!({
        "name": EDIT_FILES,
        "description": "Edit files: any number of edits, across any number of files, in one call. Put all the edits you know of into one call. All of them are checked before anything is written: if one doesn't fit, no file changes and you get every problem at once, so fix those and send the whole call again. Edits to the same file apply in order, each seeing the result of the ones before. Text is matched exactly, whitespace and indentation included, and must be in the file once, unless `replace_all` is set. It only edits; run checks yourself afterwards.",
        "parameters": {
            "type": "object",
            "properties": {
                "edits": {
                    "type": "array",
                    "minItems": 1,
                    "items": {
                        "type": "object",
                        "properties": {
                            "path": { "type": "string", "description": "The file, relative to the project root" },
                            "action": {
                                "type": "string",
                                "enum": ["replace", "insert_before", "insert_after", "replace_between", "create"],
                                "description": "replace (the default): `old_text` becomes `new_text`. insert_before / insert_after: `new_text` goes right before or after `anchor`, which stays. replace_between: everything between `start` and the first `end` after it becomes `new_text`; both markers stay. Use it to rewrite a long block without quoting it. create: a new file with `new_text` as its contents."
                            },
                            "new_text": { "type": "string", "description": "The text to put there, exactly as given: include the line breaks it needs. Empty deletes." },
                            "old_text": { "type": "string", "description": "replace: the exact text to replace" },
                            "replace_all": { "type": "boolean", "description": "replace: every match instead of the only one" },
                            "anchor": { "type": "string", "description": "insert_before, insert_after: the exact text to insert at" },
                            "start": { "type": "string", "description": "replace_between: the exact text the block comes after" },
                            "end": { "type": "string", "description": "replace_between: the exact text the block ends before" },
                            "overwrite": { "type": "boolean", "description": "create: replace the file if there is one" }
                        },
                        "required": ["path", "new_text"]
                    }
                }
            },
            "required": ["edits"]
        }
    })
}

#[derive(Clone, Copy, Debug, Default, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Action {
    #[default]
    Replace,
    InsertBefore,
    InsertAfter,
    ReplaceBetween,
    Create,
}

#[derive(Debug, Deserialize)]
struct Edit {
    path: String,
    #[serde(default)]
    action: Action,
    new_text: String,
    old_text: Option<String>,
    #[serde(default)]
    replace_all: bool,
    anchor: Option<String>,
    start: Option<String>,
    end: Option<String>,
    #[serde(default)]
    overwrite: bool,
}

/// A file as the edits leave it.
#[derive(Debug)]
struct Planned {
    path: PathBuf,
    /// Relative to the checkout.
    name: String,
    /// `None`: there's no such file yet.
    before: Option<String>,
    after: String,
    edits: usize,
}

/// What a call would do, with nothing written yet.
#[derive(Debug)]
pub(crate) struct Plan {
    files: Vec<Planned>,
}

pub(super) async fn edit_files(
    ctx: &AppContext,
    caller: BackendKind,
    thread_id: &str,
    root: &Path,
    args: &Value,
) -> Result<ToolOutput, String> {
    let plan = plan_soon(root, args).await?;
    for file in &plan.files {
        if let Some(dir) = file.path.parent() {
            record_touched_dir(&ctx.state, thread_id, dir);
        }
    }
    let (title, diff) = (plan.title(), plan.diff());
    let kind = PermissionKind::Edit;
    if !request_permission(ctx, caller, thread_id, kind, true, title, diff.clone()).await {
        return Ok("The user denied permission to make these edits. No file was changed.".into());
    }
    let text = blocking(move || plan.apply()).await?;
    Ok(ToolOutput {
        diff: Some(diff),
        ..text.into()
    })
}

/// `plan`, for async code.
pub(crate) async fn plan_soon(root: &Path, args: &Value) -> Result<Plan, String> {
    let (root, args) = (root.to_path_buf(), args.clone());
    blocking(move || plan(&root, &args)).await
}

/// What the calls of external agents changed, by thread, each with its
/// arguments. The bridge isn't told which of the agent's calls it answers, and
/// the agent's own report of that call has no diff: the two are matched by
/// their arguments (`show_diff`).
#[derive(Default)]
pub struct Diffs(Mutex<HashMap<String, Vec<(Value, String)>>>);

impl Diffs {
    pub(crate) fn keep(&self, thread_id: &str, args: Value, diff: String) {
        let mut all = self.0.lock().unwrap();
        all.entry(thread_id.into()).or_default().push((args, diff));
    }

    fn take(&self, thread_id: &str, args: &Value) -> Option<String> {
        let mut all = self.0.lock().unwrap();
        let of_thread = all.get_mut(thread_id)?;
        let at = of_thread.iter().position(|(of, _)| of == args)?;
        Some(of_thread.remove(at).1)
    }

    /// The thread's turn is over: nothing more comes for its calls.
    pub(crate) fn forget(&self, thread_id: &str) {
        self.0.lock().unwrap().remove(thread_id);
    }
}

/// Saves what an external agent's call changed with it, if it was one of
/// `edit_files`. Whoever follows the thread hears of it with the result.
pub(crate) fn show_diff(state: &AppState, thread_id: &str, call: ItemId) {
    if !state.edit_diffs.0.lock().unwrap().contains_key(thread_id) {
        return;
    }
    let args = db::call_arguments(&state.db, call);
    if let Some(diff) = args.and_then(|args| state.edit_diffs.take(thread_id, &args)) {
        db::set_call_diff(&state.db, call, &diff);
    }
}

/// Works out every edit in `args` on the files in `root`. All that's wrong
/// comes in one error.
pub(crate) fn plan(root: &Path, args: &Value) -> Result<Plan, String> {
    let edits = args.get("edits").ok_or("missing `edits`")?;
    let edits = edits.as_array().ok_or("`edits` must be a list")?;
    if edits.is_empty() {
        return Err("`edits` is empty".into());
    }
    let mut files: Vec<Planned> = Vec::new();
    let mut problems: Vec<String> = Vec::new();
    for (at, edit) in edits.iter().enumerate() {
        let named = edit.get("path").and_then(Value::as_str).unwrap_or("?");
        let done = Edit::deserialize(edit)
            .map_err(|e| e.to_string())
            .and_then(|edit| add(root, &mut files, edit));
        if let Err(why) = done {
            problems.push(format!("Edit {} ({named}): {why}", at + 1));
        }
    }
    if problems.is_empty() {
        return Ok(Plan { files });
    }
    Err(format!(
        "No file was changed: {} of {} edits can't be made. Fix them and send all the edits again.\n\n{}",
        problems.len(),
        edits.len(),
        problems.join("\n\n")
    ))
}

/// Makes `edit` on what the ones before it left.
fn add(root: &Path, files: &mut Vec<Planned>, edit: Edit) -> Result<(), String> {
    let path = resolve(root, &edit.path)?;
    let known = files.iter().position(|file| file.path == path);
    let before = match known {
        Some(_) => None,
        None => read(&path)?,
    };
    let current = match known {
        Some(at) => Some(files[at].after.as_str()),
        None => before.as_deref(),
    };
    let after = edited(current, &edit)?;
    match known {
        Some(at) => {
            files[at].after = after;
            files[at].edits += 1;
        }
        None => {
            let real_root = root.canonicalize().map_err(|e| e.to_string())?;
            let name = path.strip_prefix(&real_root).unwrap_or(&path);
            files.push(Planned {
                name: name.to_string_lossy().replace('\\', "/"),
                path,
                before,
                after,
                edits: 1,
            });
        }
    }
    Ok(())
}

/// `requested` in `root`, there or not, and also when folders on the way to it
/// are still to be made.
fn resolve(root: &Path, requested: &str) -> Result<PathBuf, String> {
    let outside =
        || format!("{OUTSIDE_ROOT_ERROR}: only files in this thread's checkout can be edited");
    let wanted = root.join(requested);
    let mut there = wanted.as_path();
    let mut missing = Vec::new();
    // A link that leads nowhere is there too: what's written would go where it
    // points.
    while there.symlink_metadata().is_err() {
        match there.components().next_back() {
            Some(Component::Normal(name)) => missing.push(name),
            _ => return Err(outside()),
        }
        there = there.parent().ok_or_else(outside)?;
    }
    let there = there
        .canonicalize()
        .map_err(|e| format!("can't be opened: {e}"))?;
    let real_root = root.canonicalize().map_err(|e| e.to_string())?;
    if !there.starts_with(&real_root) {
        return Err(outside());
    }
    if !missing.is_empty() && !there.is_dir() {
        return Err(format!("`{}` is a file, not a folder", there.display()));
    }
    Ok(missing
        .iter()
        .rev()
        .fold(there, |path, name| path.join(name)))
}

/// The file's text, or `None` if there's no file.
fn read(path: &Path) -> Result<Option<String>, String> {
    if path.is_dir() {
        return Err("it's a folder".into());
    }
    match std::fs::read(path) {
        Ok(bytes) => match String::from_utf8(bytes) {
            Ok(text) => Ok(Some(text)),
            Err(_) => Err("it isn't UTF-8 text".into()),
        },
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// `current` with `edit` made.
fn edited(current: Option<&str>, edit: &Edit) -> Result<String, String> {
    if let Action::Create = edit.action {
        if current.is_some() && !edit.overwrite {
            return Err(
                "the file exists already; edit it, or set `overwrite` to replace all of it".into(),
            );
        }
        return Ok(edit.new_text.clone());
    }
    let text = current.ok_or("there's no such file; use action `create` to make it")?;
    // An agent sees and writes plain line breaks, whichever the file has.
    let is_crlf = text.contains("\r\n") && !text.replace("\r\n", "").contains('\n');
    let own = |s: &str| match is_crlf {
        true => s.replace("\r\n", "\n").replace('\n', "\r\n"),
        false => s.to_string(),
    };
    let field = |value: &Option<String>, name: &str| match value.as_deref() {
        None | Some("") => Err(format!("`{name}` is missing")),
        Some(value) => Ok(own(value)),
    };
    let new = own(&edit.new_text);
    let spliced = |from: usize, to: usize| format!("{}{new}{}", &text[..from], &text[to..]);
    match edit.action {
        Action::Replace => {
            let old = field(&edit.old_text, "old_text")?;
            if old == new {
                return Err("`old_text` and `new_text` are the same".into());
            }
            if edit.replace_all && text.contains(&old) {
                return Ok(text.replace(&old, &new));
            }
            let at = only(text, &old, "old_text")?;
            Ok(spliced(at, at + old.len()))
        }
        Action::InsertBefore => {
            let at = only(text, &field(&edit.anchor, "anchor")?, "anchor")?;
            Ok(spliced(at, at))
        }
        Action::InsertAfter => {
            let anchor = field(&edit.anchor, "anchor")?;
            let at = only(text, &anchor, "anchor")? + anchor.len();
            Ok(spliced(at, at))
        }
        Action::ReplaceBetween => {
            let start = field(&edit.start, "start")?;
            let end = field(&edit.end, "end")?;
            let from = only(text, &start, "start")? + start.len();
            let Some(length) = text[from..].find(&end) else {
                return Err(match text.contains(&end) {
                    true => format!(
                        "`end` isn't after `start` (line {}), only before it",
                        line_of(text, from)
                    ),
                    false => missing(text, &end, "end"),
                });
            };
            Ok(spliced(from, from + length))
        }
        Action::Create => unreachable!("made above"),
    }
}

/// Where the one match of `wanted` begins, or what's wrong.
fn only(text: &str, wanted: &str, field: &str) -> Result<usize, String> {
    let found: Vec<usize> = text.match_indices(wanted).map(|(at, _)| at).collect();
    match found[..] {
        [at] => Ok(at),
        [] => Err(missing(text, wanted, field)),
        _ => {
            const SHOWN: usize = 10;
            let lines: Vec<String> = found
                .iter()
                .take(SHOWN)
                .map(|at| line_of(text, *at).to_string())
                .collect();
            Err(format!(
                "`{field}` matches {} times (lines {}{}); add lines around it so that it matches once{}",
                found.len(),
                lines.join(", "),
                if found.len() > SHOWN { ", …" } else { "" },
                if field == "old_text" { ", or set `replace_all`" } else { "" },
            ))
        }
    }
}

/// The number of the line that's at byte `at`.
fn line_of(text: &str, at: usize) -> usize {
    text[..at].matches('\n').count() + 1
}

/// Says that `wanted` isn't in `text`, and what comes closest.
fn missing(text: &str, wanted: &str, field: &str) -> String {
    /// Of the closest match, so that a long one doesn't fill the answer.
    const SHOWN: usize = 20;
    let Some((at, length)) = closest(text, wanted) else {
        return format!("`{field}` isn't in the file, nor anything like it");
    };
    let lines: Vec<&str> = text.lines().skip(at).take(length).collect();
    let squeezed = |s: &str| s.split_whitespace().collect::<Vec<_>>().join(" ");
    let why = match squeezed(&lines.join("\n")).contains(&squeezed(wanted)) {
        true => " It differs only in whitespace.",
        false => "",
    };
    let shown: Vec<&str> = lines.iter().take(SHOWN).copied().collect();
    let more = match lines.len().saturating_sub(SHOWN) {
        0 => String::new(),
        more => format!("\n({more} more lines)"),
    };
    format!(
        "`{field}` isn't in the file. The closest match is at line {}:{why}\n{}{more}",
        at + 1,
        shown.join("\n")
    )
}

/// The lines of `text` most like `wanted`: the index of the first, and how
/// many. `None` if none is much like it.
fn closest(text: &str, wanted: &str) -> Option<(usize, usize)> {
    /// What Python's `difflib.get_close_matches` calls close.
    const ALIKE: f32 = 0.6;
    let lines: Vec<&str> = text.lines().map(str::trim).collect();
    let all: Vec<&str> = wanted.lines().map(str::trim).collect();
    // Which line of `wanted` to go by: the longest says the most.
    let (key_at, key) = all.iter().enumerate().max_by_key(|(_, line)| line.len())?;
    if key.is_empty() {
        return None;
    }
    let mut best: Option<(usize, usize, f32)> = None;
    for (at, line) in lines.iter().enumerate() {
        let alike = likeness(line, key);
        if alike < ALIKE {
            continue;
        }
        // The rest of the lines tell copies of that one apart.
        let first = at.saturating_sub(key_at);
        let same = all
            .iter()
            .zip(&lines[first..])
            .filter(|(a, b)| a == b && !a.is_empty())
            .count();
        if best.is_none_or(|(_, s, a)| (same, alike) > (s, a)) {
            best = Some((first, same, alike));
        }
    }
    best.map(|(first, ..)| (first, all.len()))
}

/// How alike two lines are, from 0 to 1.
fn likeness(a: &str, b: &str) -> f32 {
    /// Comparing long lines takes too long to be worth it.
    const LONGEST: usize = 400;
    if a == b || (!a.is_empty() && !b.is_empty() && a.contains(b)) {
        return 1.0;
    }
    // As much as could be the same: most lines needn't be compared.
    let (short, long) = (a.len().min(b.len()), a.len().max(b.len()));
    if long > LONGEST || 2 * short < long {
        return 0.0;
    }
    TextDiff::from_chars(a, b).ratio()
}

impl Plan {
    /// "Edit src/a.rs", "Edit 3 files".
    pub(crate) fn title(&self) -> String {
        match &self.files[..] {
            [file] if file.before.is_none() => format!("Create {}", file.name),
            [file] => format!("Edit {}", file.name),
            files => format!("Edit {} files", files.len()),
        }
    }

    /// The changes to every file, as `git diff` writes them.
    pub(crate) fn diff(&self) -> String {
        self.files.iter().map(Planned::diff).collect()
    }

    /// Writes every file, or, if one can't be, none.
    fn apply(self) -> Result<String, String> {
        // The user may have taken a while to allow it.
        for file in &self.files {
            if read(&file.path).ok().as_ref() != Some(&file.before) {
                return Err(format!(
                    "No file was changed: {} changed in the meantime. Read it again and redo the edits.",
                    file.name
                ));
            }
        }
        let mut made_dirs = Vec::new();
        for (at, file) in self.files.iter().enumerate() {
            let Err(why) = file.write(&mut made_dirs) else {
                continue;
            };
            // This one too: it may be written in part.
            let left: Vec<String> = self.files[..=at]
                .iter()
                .filter_map(|file| {
                    let e = file.restore().err()?;
                    Some(format!("{} ({e})", file.name))
                })
                .collect();
            for dir in made_dirs.iter().rev() {
                let _ = std::fs::remove_dir(dir);
            }
            return Err(match left.is_empty() {
                true => format!("No file was changed: {} can't be written: {why}", file.name),
                false => format!(
                    "{} can't be written: {why}. These couldn't be put back as they were, so check them: {}",
                    file.name,
                    left.join(", ")
                ),
            });
        }
        let said: Vec<String> = self.files.iter().map(Planned::summary).collect();
        Ok(said.join("\n"))
    }
}

impl Planned {
    fn diff(&self) -> String {
        let old = self.before.as_deref().unwrap_or_default();
        let name = &self.name;
        let mut out = format!("diff --git a/{name} b/{name}\n");
        let from = match self.before {
            Some(_) => format!("a/{name}"),
            None => {
                out.push_str("new file mode 100644\n");
                "/dev/null".into()
            }
        };
        let changes = TextDiff::from_lines(old, &self.after);
        let mut hunks = changes.unified_diff();
        out.push_str(&hunks.header(&from, &format!("b/{name}")).to_string());
        if !out.ends_with('\n') {
            out.push('\n');
        }
        out
    }

    /// "Edited src/a.rs: 2 edits, +5 -3 at lines 10, 42".
    fn summary(&self) -> String {
        const SHOWN: usize = 10;
        let Some(before) = &self.before else {
            return format!(
                "Created {}: {} lines",
                self.name,
                self.after.lines().count()
            );
        };
        let diff = TextDiff::from_lines(before.as_str(), &self.after);
        let count = |tag| diff.iter_all_changes().filter(|c| c.tag() == tag).count();
        let hunks = diff.grouped_ops(0);
        let starts = hunks.iter().filter_map(|ops| ops.first());
        let lines: Vec<String> = starts
            .take(SHOWN)
            .map(|op| (op.new_range().start + 1).to_string())
            .collect();
        if lines.is_empty() {
            return format!("{}: the edits left it as it was", self.name);
        }
        format!(
            "Edited {}: {} edit{}, +{} -{} at line{} {}{}",
            self.name,
            self.edits,
            if self.edits == 1 { "" } else { "s" },
            count(ChangeTag::Insert),
            count(ChangeTag::Delete),
            if hunks.len() == 1 { "" } else { "s" },
            lines.join(", "),
            if hunks.len() > SHOWN { ", …" } else { "" },
        )
    }

    /// Adds the folders it makes to `made`.
    fn write(&self, made: &mut Vec<PathBuf>) -> io::Result<()> {
        let mut dirs: Vec<&Path> = Vec::new();
        let parents = self.path.ancestors().skip(1);
        dirs.extend(parents.take_while(|dir| !dir.exists()));
        for dir in dirs.into_iter().rev() {
            std::fs::create_dir(dir)?;
            made.push(dir.to_path_buf());
        }
        std::fs::write(&self.path, &self.after)
    }

    fn restore(&self) -> io::Result<()> {
        match &self.before {
            // Untouched, if it's the one that couldn't be opened.
            Some(before) if read(&self.path).ok().flatten().as_ref() == Some(before) => Ok(()),
            Some(before) => std::fs::write(&self.path, before),
            None => match std::fs::remove_file(&self.path) {
                Err(_) if self.path.symlink_metadata().is_err() => Ok(()),
                done => done,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIB: &str = "fn one() {\n    1\n}\n\nfn two() {\n    2\n}\n";

    /// A checkout with `src/lib.rs` (`LIB`) and `notes.md`.
    fn checkout() -> PathBuf {
        let root = crate::test_support::scratch_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::write(root.join("src/lib.rs"), LIB).unwrap();
        std::fs::write(root.join("notes.md"), "# Notes\n").unwrap();
        root
    }

    fn run(root: &Path, edits: Value) -> Result<String, String> {
        plan(root, &json!({ "edits": edits }))?.apply()
    }

    fn text(root: &Path, name: &str) -> String {
        std::fs::read_to_string(root.join(name)).unwrap()
    }

    #[test]
    fn edits_several_files_at_once() {
        let root = checkout();
        let said = run(
            &root,
            json!([
                { "path": "src/lib.rs", "old_text": "    1\n", "new_text": "    10\n    + 1\n" },
                { "path": "notes.md", "action": "insert_after", "anchor": "# Notes\n", "new_text": "\nHi.\n" },
                { "path": "src/deep/er/new.rs", "action": "create", "new_text": "a\nb\n" },
                { "path": "src/lib.rs", "action": "insert_before", "anchor": "fn two", "new_text": "/// Two.\n" },
            ]),
        );
        assert_eq!(
            said.unwrap(),
            "Edited src/lib.rs: 2 edits, +3 -1 at lines 2, 6\n\
             Edited notes.md: 1 edit, +2 -0 at line 2\n\
             Created src/deep/er/new.rs: 2 lines"
        );
        assert_eq!(
            text(&root, "src/lib.rs"),
            "fn one() {\n    10\n    + 1\n}\n\n/// Two.\nfn two() {\n    2\n}\n"
        );
        assert_eq!(text(&root, "notes.md"), "# Notes\n\nHi.\n");
        assert_eq!(text(&root, "src/deep/er/new.rs"), "a\nb\n");
    }

    #[test]
    fn edits_to_a_file_see_the_ones_before() {
        let root = checkout();
        let edits = json!([
            { "path": "src/lib.rs", "old_text": "one", "new_text": "uno" },
            { "path": "./src/lib.rs", "old_text": "fn uno()", "new_text": "fn uno(n: u8)" },
            { "path": "new.txt", "action": "create", "new_text": "x" },
            { "path": "new.txt", "old_text": "x", "new_text": "y" },
        ]);
        run(&root, edits).unwrap();
        assert!(text(&root, "src/lib.rs").starts_with("fn uno(n: u8) {"));
        assert_eq!(text(&root, "new.txt"), "y");
    }

    #[test]
    fn one_miss_leaves_every_file_and_all_are_told() {
        let root = checkout();
        let why = run(
            &root,
            json!([
                { "path": "notes.md", "old_text": "Notes", "new_text": "Changed" },
                { "path": "src/lib.rs", "old_text": "fn two() {\n  2", "new_text": "" },
                { "path": "src/lib.rs", "old_text": "fn", "new_text": "pub fn" },
                { "path": "src/lib.rs", "old_text": "impl Display for Nothing", "new_text": "" },
                { "path": "gone.rs", "old_text": "a", "new_text": "b" },
                { "path": "made.rs", "action": "create", "new_text": "b" },
                { "path": "notes.md" },
            ]),
        )
        .unwrap_err();
        assert!(
            why.starts_with("No file was changed: 5 of 7 edits"),
            "{why}"
        );
        assert!(
            why.contains("Edit 2 (src/lib.rs): `old_text` isn't in the file. The closest match is at line 5: It differs only in whitespace.\nfn two() {\n    2\n"),
            "{why}"
        );
        assert!(why.contains("matches 2 times (lines 1, 5)"), "{why}");
        assert!(why.contains("nor anything like it"), "{why}");
        assert!(
            why.contains("Edit 5 (gone.rs): there's no such file"),
            "{why}"
        );
        assert!(
            why.contains("Edit 7 (notes.md): missing field `new_text`"),
            "{why}"
        );
        assert_eq!(text(&root, "notes.md"), "# Notes\n");
        assert_eq!(text(&root, "src/lib.rs"), LIB);
        assert!(!root.join("made.rs").exists());
    }

    #[test]
    fn the_closest_match_is_the_likeliest_copy() {
        let text = "let a = read(x);\nstop();\n\nlet a = read(x);\ngo();\n";
        assert_eq!(closest(text, "let a = reed(x);\ngo();\n"), Some((3, 2)));
        assert_eq!(closest(text, "something else entirely"), None);
        assert_eq!(closest(text, "\n"), None);
        assert_eq!(closest("", "a"), None);
    }

    #[test]
    fn replaces_every_match_when_asked() {
        let root = checkout();
        let all = json!([{ "path": "src/lib.rs", "old_text": "fn ", "new_text": "pub fn ", "replace_all": true }]);
        run(&root, all).unwrap();
        assert_eq!(text(&root, "src/lib.rs"), LIB.replace("fn ", "pub fn "));
    }

    #[test]
    fn replaces_what_is_between_two_markers() {
        let root = checkout();
        let between = |start: &str, end: &str| json!([{ "path": "src/lib.rs", "action": "replace_between", "start": start, "end": end, "new_text": "\n    22\n" }]);
        run(&root, between("fn two() {", "}")).unwrap();
        assert_eq!(
            text(&root, "src/lib.rs"),
            "fn one() {\n    1\n}\n\nfn two() {\n    22\n}\n"
        );
        let why = run(&root, between("fn two() {", "fn one")).unwrap_err();
        assert!(why.contains("`end` isn't after `start` (line 5)"), "{why}");
        let why = run(&root, between("() {", "}")).unwrap_err();
        assert!(why.contains("`start` matches 2 times"), "{why}");
        let why = run(&root, between("fn two() {", "")).unwrap_err();
        assert!(why.contains("`end` is missing"), "{why}");
    }

    #[test]
    fn creates_over_a_file_only_when_told_to() {
        let root = checkout();
        let create = |overwrite: bool| json!([{ "path": "notes.md", "action": "create", "new_text": "new\n", "overwrite": overwrite }]);
        assert!(run(&root, create(false))
            .unwrap_err()
            .contains("exists already"));
        assert_eq!(text(&root, "notes.md"), "# Notes\n");
        run(&root, create(true)).unwrap();
        assert_eq!(text(&root, "notes.md"), "new\n");
    }

    #[test]
    fn keeps_a_files_line_breaks() {
        let root = checkout();
        std::fs::write(root.join("dos.txt"), "a\r\nb\r\nc\r\n").unwrap();
        run(
            &root,
            json!([{ "path": "dos.txt", "old_text": "a\nb\n", "new_text": "x\ny\n" }]),
        )
        .unwrap();
        assert_eq!(text(&root, "dos.txt"), "x\r\ny\r\nc\r\n");
    }

    #[test]
    fn stays_in_the_checkout() {
        let root = checkout();
        let elsewhere = checkout();
        let absolute = elsewhere.join("notes.md");
        let mut paths = vec![
            "../out.txt".to_string(),
            "missing/../../out.txt".into(),
            absolute.display().to_string(),
            "/nonexistent-ai-leash/out.txt".into(),
        ];
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            symlink(&elsewhere, root.join("link")).unwrap();
            symlink(elsewhere.join("unmade"), root.join("dangling")).unwrap();
            paths.extend(["link/new.txt".into(), "dangling".into()]);
        }
        for path in &paths {
            let edit =
                json!([{ "path": path, "action": "create", "new_text": "x", "overwrite": true }]);
            run(&root, edit).expect_err(path);
        }
        assert_eq!(text(&elsewhere, "notes.md"), "# Notes\n");
        assert!(!elsewhere.join("new.txt").exists() && !elsewhere.join("unmade").exists());
        // Its own files by their whole path will do.
        let own = root.join("notes.md").display().to_string();
        run(
            &root,
            json!([{ "path": own, "old_text": "Notes", "new_text": "N" }]),
        )
        .unwrap();
    }

    #[test]
    fn refuses_what_is_not_a_text_file() {
        let root = checkout();
        std::fs::write(root.join("bin"), [0xff, 0xfe, 0x00]).unwrap();
        for path in ["bin", "src", "notes.md/x"] {
            let edit =
                json!([{ "path": path, "action": "create", "new_text": "x", "overwrite": true }]);
            run(&root, edit).expect_err(path);
        }
    }

    #[test]
    fn a_file_that_changed_in_the_meantime_is_left() {
        let root = checkout();
        let edits = json!({ "edits": [
            { "path": "src/lib.rs", "old_text": "one", "new_text": "uno" },
            { "path": "notes.md", "old_text": "Notes", "new_text": "N" },
        ] });
        let plan = plan(&root, &edits).unwrap();
        std::fs::write(root.join("notes.md"), "# Notes of mine\n").unwrap();
        assert!(plan
            .apply()
            .unwrap_err()
            .contains("notes.md changed in the meantime"));
        assert_eq!(text(&root, "src/lib.rs"), LIB);
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_write_puts_the_others_back() {
        let root = checkout();
        let edits = json!({ "edits": [
            { "path": "src/lib.rs", "old_text": "one", "new_text": "uno" },
            { "path": "made/new.txt", "action": "create", "new_text": "x" },
            { "path": "late/new.txt", "action": "create", "new_text": "x" },
        ] });
        let plan = plan(&root, &edits).unwrap();
        // Nothing to read there, and no folder to be made either.
        std::os::unix::fs::symlink("nowhere", root.join("late")).unwrap();
        let why = plan.apply().unwrap_err();
        assert!(why.starts_with("No file was changed: "), "{why}");
        assert_eq!(text(&root, "src/lib.rs"), LIB);
        assert!(!root.join("made").exists() && !root.join("nowhere").exists());
    }

    #[test]
    fn the_diff_is_one_patch_of_every_file() {
        let root = checkout();
        let edits = json!({ "edits": [
            { "path": "notes.md", "old_text": "Notes", "new_text": "N" },
            { "path": "new.txt", "action": "create", "new_text": "x\n" },
        ] });
        let plan = plan(&root, &edits).unwrap();
        assert_eq!(plan.title(), "Edit 2 files");
        assert_eq!(
            plan.diff(),
            "diff --git a/notes.md b/notes.md\n--- a/notes.md\n+++ b/notes.md\n@@ -1 +1 @@\n-# Notes\n+# N\n\
             diff --git a/new.txt b/new.txt\nnew file mode 100644\n--- /dev/null\n+++ b/new.txt\n@@ -0,0 +1 @@\n+x\n"
        );
    }

    /// The native agent's call at each permission level: whether the user is
    /// asked, once and with the diff, and what no does.
    #[tokio::test]
    async fn asks_as_the_level_says() {
        use crate::test_support::answer_next;
        use crate::tools::{set_level, PermissionLevel};
        let t = crate::app_context::tests::test_context();
        let edit = |new: &str| {
            json!({ "edits": [
                { "path": "notes.md", "action": "create", "overwrite": true, "new_text": new },
            ] })
        };
        let root = checkout();
        let call = |caller, new: &str| {
            let (ctx, root, args) = (t.ctx.clone(), root.clone(), edit(new));
            async move { edit_files(&ctx, caller, "t", &root, &args).await.unwrap() }
        };
        use BackendKind::{Acp, Native};
        let (said, asked) = tokio::join!(call(Native, "a\n"), answer_next(&t.ctx, false));
        assert!(said.text.contains("denied") && said.diff.is_none());
        assert_eq!(text(&root, "notes.md"), "# Notes\n");
        assert_eq!(asked.title, "Edit notes.md");
        let (said, _) = tokio::join!(call(Native, "a\n"), answer_next(&t.ctx, true));
        assert_eq!(said.diff, Some(asked.detail));
        assert_eq!(text(&root, "notes.md"), "a\n");
        // Nobody answers these: they'd wait for ever.
        call(Acp, "b\n").await;
        for level in [PermissionLevel::AutoReview, PermissionLevel::FullAccess] {
            set_level(&t.ctx.state, "t", level);
            call(Native, level.id()).await;
            assert_eq!(text(&root, "notes.md"), level.id());
        }
    }
}
