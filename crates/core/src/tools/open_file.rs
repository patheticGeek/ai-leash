//! `open_file`: the agent shows the user a file in the thread's side panel
//! (the file viewer tab; Markdown opens in its rendered Preview, HTML in a
//! browser tab) — e.g. a
//! spec it just wrote, for the user to review right there. Offered to the
//! native agent and, relayed over the MCP bridge, to ACP agents; either way
//! the path is confined to the thread's own checkout.
//!
//! Clients hear of it by the topic `opened_files`; the window's side is
//! `useAgentOpenFile`.

use crate::app_context::AppContext;
use crate::commands;
use crate::files;
use crate::host::{Answer, Caller, Follow};
use crate::thread::worktree::is_same;
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::registry::OpenedFilesTopic;
use ai_leash_protocol::window::OpenedFilesEvent;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

impl Follow for OpenedFilesTopic {
    async fn state(_: &AppContext, _: &Caller, _: &Empty) -> Answer<Empty> {
        Ok(Empty {})
    }
}

/// Resolves `args` against `root`: the path must name an existing file
/// inside it.
pub(crate) fn resolve(root: &Path, args: &Value) -> Result<(PathBuf, Option<u64>), String> {
    let path = args
        .get("path")
        .and_then(Value::as_str)
        .ok_or("missing `path`")?;
    let resolved = commands::resolve_within_root(root, path).map_err(|e| {
        if e == commands::OUTSIDE_ROOT_ERROR {
            format!(
                "`{path}` is outside this thread's checkout ({})",
                root.display()
            )
        } else {
            format!("can't open `{path}`: {e}")
        }
    })?;
    if !resolved.exists() {
        return Err(format!("there's no file at `{path}`"));
    }
    if !resolved.is_file() {
        return Err(format!("`{path}` is not a file"));
    }
    if !files::can_view_file(&resolved) {
        return Err(format!(
            "`{path}` is a binary file the side panel can't show. It opens text \
             files, images (png, jpg, gif, webp, avif, bmp, ico, svg) and PDFs."
        ));
    }
    let line = args.get("line").and_then(Value::as_u64).filter(|&l| l > 0);
    Ok((resolved, line))
}

pub(super) fn open_file(
    ctx: &AppContext,
    thread_id: &str,
    root: &Path,
    args: &Value,
) -> Result<String, String> {
    let (path, line) = resolve(root, args)?;
    let shown = commands::top_level_thread_id(&ctx.state, thread_id);
    let shown = commands::get_thread_cwd(&ctx.state, &shown);
    if shown.is_ok_and(|shown| !is_same(&shown, root)) {
        return Err("The user's window shows the checkout of the thread that spawned you, and you work in another one. Give the file's path in your result instead.".into());
    }
    let opened = OpenedFilesEvent::Opened {
        thread_id: commands::top_level_thread_id(&ctx.state, thread_id),
        path: path.display().to_string(),
        line,
    };
    ctx.state.topics.tell::<OpenedFilesTopic>("", opened);
    let shown = path
        .strip_prefix(root.canonicalize().unwrap_or_default())
        .unwrap_or(&path);
    let rendered = if line.is_none() && is_html(&path) {
        // The window opens it as the user has it (Settings > Files).
        let preferences = ctx.state.device_preferences.lock().unwrap();
        if preferences.html_opens_as == "preview" {
            " (in a browser tab)"
        } else {
            " (as its source: the user has HTML files open that way, and can press Preview)"
        }
    } else if is_markdown(&path) {
        " (as a rendered preview)"
    } else if is_media(&path) {
        " (in its viewer)"
    } else {
        ""
    };
    Ok(format!(
        "Opened `{}` in the user's side panel{rendered}.",
        shown.display()
    ))
}

fn is_media(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .is_some_and(|e| files::VIEWABLE_MEDIA_EXTENSIONS.contains(&e.as_str()))
}

fn is_html(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("html") || e.eq_ignore_ascii_case("htm"))
}

fn is_markdown(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(str::to_ascii_lowercase)
            .as_deref(),
        Some("md" | "markdown")
    )
}

/// The native/bridge-shared definition (see `action_tools::action_defs`).
pub(crate) fn open_file_def() -> Value {
    json!({
        "name": "open_file",
        "description": "Open a file for the user in this thread's side panel, so they can read or review it without leaving the thread. Markdown files open as a rendered preview; HTML files (.html, .htm) open running, as a page in a browser tab, unless the user has HTML files open as source, so use it to show a prototype or mockup you wrote; call it again after editing one to refresh it; images (png, jpg, gif, webp, avif, bmp, ico, svg) and PDFs open in a viewer. Other binary files can't be opened. Use it after writing or substantially changing a document the user should look at (a spec, plan, design doc, README), or to point them at code you're discussing. It only shows the file; it doesn't read it for you. The path must be inside this thread's checkout.",
        "parameters": {
            "type": "object",
            "properties": {
                "path": { "type": "string", "description": "Path relative to the project root (or absolute, inside it)" },
                "line": { "type": "integer", "description": "Optional 1-based line to scroll to and select; opens the source rather than the Markdown or HTML preview" }
            },
            "required": ["path"]
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::test_context;
    use crate::commands::SubAgentLink;
    use crate::test_support::{follow, phone};
    use ai_leash_protocol::host::Access;

    fn tmp() -> PathBuf {
        let dir = crate::test_support::scratch_dir()
            .join(format!("ai-leash-open-file-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("docs")).unwrap();
        std::fs::write(dir.join("docs/spec.md"), "# Spec\n").unwrap();
        dir
    }

    #[test]
    fn resolves_a_file_inside_the_root() {
        let root = tmp();
        let (path, line) = resolve(&root, &json!({ "path": "docs/spec.md", "line": 3 })).unwrap();
        assert_eq!(path, root.canonicalize().unwrap().join("docs/spec.md"));
        assert_eq!(line, Some(3));
        assert!(is_markdown(&path));
        let (_, line) = resolve(&root, &json!({ "path": "docs/spec.md", "line": 0 })).unwrap();
        assert_eq!(line, None);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn who_follows_hears_which_file_to_show() {
        let t = test_context();
        let _link = SubAgentLink::new(&t.ctx.state, "t1", "sub");
        let mut heard = follow(&t.ctx, phone(Access::Read), "opened_files", json!({}));
        heard.next().await;
        let root = tmp();
        open_file(&t.ctx, "sub", &root, &json!({ "path": "docs/spec.md" })).unwrap();
        let path = root.canonicalize().unwrap().join("docs/spec.md");
        let opened = json!({ "type": "opened", "threadId": "t1", "path": path });
        assert_eq!(heard.until(|_| true).await, opened);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn knows_html_files() {
        assert!(is_html(Path::new("/p/mock.html")));
        assert!(is_html(Path::new("/p/OLD.HTM")));
        assert!(!is_html(Path::new("/p/spec.md")));
        assert!(!is_html(Path::new("/p/html")));
    }

    #[test]
    fn rejects_paths_outside_the_root_dirs_and_missing_files() {
        let root = tmp();
        let outside = resolve(&root, &json!({ "path": "../" })).unwrap_err();
        assert!(
            outside.contains("outside this thread's checkout"),
            "{outside}"
        );
        let abs = resolve(&root, &json!({ "path": "/etc/hostname" })).unwrap_err();
        assert!(abs.contains("outside"), "{abs}");
        let dir = resolve(&root, &json!({ "path": "docs" })).unwrap_err();
        assert!(dir.contains("is not a file"), "{dir}");
        let missing = resolve(&root, &json!({ "path": "nope.md" })).unwrap_err();
        assert!(missing.contains("no file at"), "{missing}");
        assert!(resolve(&root, &json!({})).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn rejects_binary_files_but_opens_images_and_pdfs() {
        let root = tmp();
        std::fs::write(root.join("app.bin"), [0x7f, b'E', b'L', b'F', 0, 1]).unwrap();
        std::fs::write(root.join("shot.png"), [0x89, b'P', b'N', b'G', 0]).unwrap();
        std::fs::write(root.join("doc.pdf"), b"%PDF-1.4\n\0").unwrap();
        let binary = resolve(&root, &json!({ "path": "app.bin" })).unwrap_err();
        assert!(binary.contains("binary file"), "{binary}");
        assert!(resolve(&root, &json!({ "path": "shot.png" })).is_ok());
        assert!(resolve(&root, &json!({ "path": "doc.pdf" })).is_ok());
        std::fs::remove_dir_all(root).unwrap();
    }
}
