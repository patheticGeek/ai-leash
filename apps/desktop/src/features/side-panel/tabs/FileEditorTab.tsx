import { anchorComment, linesOf } from "@ai-leash/core/workspace";
import { CommentThread, FileEditorFrame } from "@ai-leash/ui/panels";
import {
  isMarkdownFile,
  languageForFile,
  markdownWithFences,
  useToast,
} from "@ai-leash/ui/primitives";
import {
  Annotation,
  Compartment,
  EditorState,
  type Extension,
} from "@codemirror/state";
import { basicSetup, EditorView } from "codemirror";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePreference } from "../../../data/preferences";
import {
  addReviewComment,
  deleteReviewComment,
  editReviewComment,
  useReviewComments,
} from "../../../data/review";
import { pathIn } from "../../../lib/checkoutPaths";
import { codeTheme, markdownTheme } from "../../../lib/codeTheme";
import { isSvgFile } from "../../../lib/fileKinds";
import { folderOf, isHtmlFile } from "../../../lib/markdownLinks";
import { formatShortcut } from "../../../lib/shortcuts";
import { useActiveCheckout } from "../../../lib/useActiveCheckout";
import { useAppStore } from "../../../store";
import type { FileViewMode } from "../../../store/projectSlice";
import {
  type CommentThreadHosts,
  type CommentThreadSpec,
  reviewExtension,
  showCommentThreads,
} from "../../review/reviewEditor";

// How far down `el` is scrolled, 0–1.
function scrollFraction(el: HTMLElement): number {
  const max = el.scrollHeight - el.clientHeight;
  return max > 0 ? el.scrollTop / max : 0;
}

// A file's highlighting (@ai-leash/ui's `codeLanguages.ts`): what the editor
// starts with, and the language still loading, if any — each loads the first
// time a file needs it, then is at hand for every later file.
function languageFor(path: string): {
  now: Extension;
  later: Promise<Extension> | null;
} {
  if (isMarkdownFile(path)) {
    return {
      // Fenced blocks are highlighted in their own language — any one the
      // editor knows, loaded when a block first needs it.
      now: [markdownWithFences(), markdownTheme],
      later: null,
    };
  }
  const language = languageForFile(path);
  if (!language) return { now: [], later: null };
  if (language.support) return { now: language.support, later: null };
  return { now: [], later: language.load() };
}

// Marks the transaction that loads a newer copy of the file from disk
// (`reloadChangedFiles`) into the view, so it isn't taken for typing.
const fromDisk = Annotation.define<boolean>();

const NEW_THREAD = "new";
const SAVE_KEYS = formatShortcut("mod+enter");

// One open file's editor — `path` is the tab's own file, not the store's
// `activePath`, since a file tab in each area can be showing at once.
export default function FileEditorTab({ path }: { path: string }) {
  const openFiles = useAppStore((s) => s.openFiles);
  const updateContent = useAppStore((s) => s.updateContent);
  const saveFile = useAppStore((s) => s.saveFile);
  const discardEdits = useAppStore((s) => s.discardEdits);
  const openPreviewTab = useAppStore((s) => s.openPreviewTab);
  // Review comments (`features/review/`) belong to the thread the
  // file is open in; a new thread has none until its first message.
  const threadId = useAppStore((s) => s.activeThreadId);
  const allComments = useReviewComments(threadId);
  const checkoutPath = useActiveCheckout()?.path ?? "";
  const showToast = useToast();
  const canComment = threadId !== null;
  // Lines picked in the gutter for a comment not yet written.
  const [picked, setPicked] = useState<{ from: number; to: number } | null>(
    null,
  );
  // The DOM CodeMirror made for each thread widget, to portal it into.
  const [hosts, setHosts] = useState<ReadonlyMap<string, HTMLElement>>(
    () => new Map(),
  );
  const commentThreadHosts = useRef<CommentThreadHosts>({
    mount: (id, el) => setHosts((m) => new Map(m).set(id, el)),
    unmount: (id, el) =>
      setHosts((m) => {
        if (m.get(id) !== el) return m;
        const next = new Map(m);
        next.delete(id);
        return next;
      }),
  }).current;

  // Markdown gets a rendered Preview beside its Source (the editor), and an
  // SVG an image Preview. An SVG opens as its image until switched; the
  // last switch made on a Markdown file is how the next one opens.
  const isMarkdown = isMarkdownFile(path);
  const isSvg = isSvgFile(path);
  const mode: FileViewMode = useAppStore((s) =>
    isMarkdown
      ? (s.fileViewModes[path] ?? s.defaultFileViewMode)
      : isSvg
        ? (s.fileViewModes[path] ?? "preview")
        : "source",
  );
  const setFileViewMode = useAppStore((s) => s.setFileViewMode);
  // A Markdown preview is as wide as the thread's transcript.
  const transcriptWidth = usePreference("transcriptWidth");
  const previewRef = useRef<HTMLDivElement>(null);
  // Where the view being left was scrolled to, to carry over on a switch.
  const carriedScroll = useRef<number | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const activeFile = openFiles.find((f) => f.path === path);
  // As the comments have it. The host knows where the links in it lead.
  const reviewPath = activeFile?.hostPath ?? pathIn(checkoutPath, path);
  // A restored tab mounts before its file's content has been read in.
  const loaded = !!activeFile;
  const content = activeFile?.content;

  // This file's comments where they sit in its current text, saved or not.
  const comments = useMemo(
    () =>
      allComments
        .filter((c) => c.path === reviewPath && !c.isRemoved)
        .map((comment) => ({
          comment,
          anchor: anchorComment(comment, content ?? ""),
        })),
    [allComments, reviewPath, content],
  );
  const commentThreads: CommentThreadSpec[] = comments.map(
    ({ comment, anchor }) => ({
      id: comment.id,
      startLine: anchor.startLine,
      endLine: anchor.endLine,
      isHighlighted: !anchor.isOutdated,
    }),
  );
  if (picked) {
    commentThreads.push({
      id: NEW_THREAD,
      startLine: picked.from,
      endLine: picked.to,
      isHighlighted: true,
    });
  }
  const commentThreadsKey = JSON.stringify(commentThreads);

  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally only recreates the CodeMirror view on file switch (path) or once its content first loads. activeFile.* / updateContent must NOT be deps — activeFile.content changes on every keystroke via updateContent's own updateListener callback below, and depending on it would destroy+recreate the editor (losing cursor, selection, undo history) on every character typed. updateContent is a stable Zustand action reference anyway.
  useEffect(() => {
    viewRef.current?.destroy();
    viewRef.current = null;
    if (!containerRef.current || !activeFile) return;

    // A language not loaded yet is swapped in when it arrives, unless the
    // tab has moved on to another file (or closed) by then.
    const language = new Compartment();
    const { now, later } = languageFor(path);
    const view = new EditorView({
      parent: containerRef.current,
      state: EditorState.create({
        doc: activeFile.content,
        extensions: [
          basicSetup,
          codeTheme,
          language.of(now),
          canComment
            ? reviewExtension({
                hosts: commentThreadHosts,
                onPick: (from, to) => setPicked({ from, to }),
              })
            : [],
          EditorView.updateListener.of((update) => {
            if (
              update.docChanged &&
              !update.transactions.some((tr) => tr.annotation(fromDisk))
            ) {
              updateContent(activeFile.path, update.state.doc.toString());
            }
          }),
        ],
      }),
    });
    viewRef.current = view;
    let isCurrent = true;
    later?.then(
      (support) => {
        if (isCurrent) {
          view.dispatch({ effects: language.reconfigure(support) });
        }
      },
      // Couldn't load (offline chunk, bad grammar): stays plain text.
      () => {},
    );
    return () => {
      isCurrent = false;
      view.destroy();
    };
  }, [path, loaded, canComment]);

  // An `@path:12-18` badge's click (`openFile`'s `lines`): select those
  // lines and scroll them into view, once the file is loaded.
  const revealLines = useAppStore((s) =>
    s.revealLines?.path === path ? s.revealLines : null,
  );
  const clearRevealLines = useAppStore((s) => s.clearRevealLines);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `loaded` re-runs it once the view exists
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !revealLines) return;
    // Lines are the source's: show it first, and come back once it's shown.
    if (mode !== "source") {
      setFileViewMode(path, "source");
      return;
    }
    const { doc } = view.state;
    const clamp = (n: number) => Math.min(Math.max(1, n), doc.lines);
    const from = doc.line(clamp(revealLines.startLine)).from;
    const to = doc.line(clamp(revealLines.endLine)).to;
    view.dispatch({
      selection: { anchor: from, head: to },
      effects: EditorView.scrollIntoView(from, { y: "center" }),
    });
    view.focus();
    clearRevealLines();
  }, [revealLines, loaded, mode]);

  // Switching between Preview and Source keeps the place: the same share of
  // the way down. Source scrolls by line, which CodeMirror can do before it
  // has re-measured after being hidden.
  useLayoutEffect(() => {
    const fraction = carriedScroll.current;
    carriedScroll.current = null;
    if (fraction === null) return;
    if (mode === "preview") {
      const el = previewRef.current;
      if (el) el.scrollTop = fraction * (el.scrollHeight - el.clientHeight);
      return;
    }
    const view = viewRef.current;
    if (!view) return;
    const { doc } = view.state;
    const line = doc.line(1 + Math.round(fraction * (doc.lines - 1)));
    view.dispatch({
      effects: EditorView.scrollIntoView(line.from, { y: "start" }),
    });
  }, [mode]);

  function switchView(next: FileViewMode) {
    if (next === mode) return;
    // An SVG's image has no "place" to carry, and its switch is its own.
    if (!isMarkdown) {
      setFileViewMode(path, next);
      return;
    }
    const view = viewRef.current;
    if (mode === "preview") {
      if (previewRef.current) {
        carriedScroll.current = scrollFraction(previewRef.current);
      }
    } else if (view) {
      // The top visible line's share of the file, not the pixel share,
      // which comment threads and wrapped lines skew.
      const top = view.lineBlockAtHeight(
        view.scrollDOM.getBoundingClientRect().top - view.documentTop,
      );
      const { doc } = view.state;
      carriedScroll.current =
        doc.lines > 1 ? (doc.lineAt(top.from).number - 1) / (doc.lines - 1) : 0;
    }
    setFileViewMode(path, next, true);
  }

  // A newer copy from disk (an agent's edit — see `reloadChangedFiles`):
  // swap it into the view. Typing round-trips through the store unchanged,
  // so it never differs here.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || content === undefined) return;
    if (view.state.doc.toString() === content) return;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: content },
      annotations: fromDisk.of(true),
    });
  }, [content]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `commentThreadsKey` is `commentThreads` by value; path/loaded/canComment re-run it on a fresh view
  useEffect(() => {
    if (viewRef.current && canComment)
      showCommentThreads(viewRef.current, commentThreads);
  }, [commentThreadsKey, path, loaded, canComment]);

  if (!activeFile) return null;

  const orSayWhy = (done: Promise<void>) =>
    void done.catch((e) => showToast({ type: "error", body: String(e) }));

  async function addComment(body: string) {
    if (!threadId || !picked || content === undefined) return;
    await addReviewComment({
      threadId,
      path: reviewPath,
      startLine: picked.from,
      endLine: picked.to,
      snippet: linesOf(content, picked.from, picked.to),
      body,
    });
    setPicked(null);
  }

  function commentThreadFor(id: string) {
    if (id === NEW_THREAD) {
      return (
        picked && (
          <CommentThread
            saveKeys={SAVE_KEYS}
            startLine={picked.from}
            endLine={picked.to}
            onSave={addComment}
            onCancel={() => setPicked(null)}
          />
        )
      );
    }
    const found = comments.find((c) => c.comment.id === id);
    if (!found || !threadId) return null;
    const { comment, anchor } = found;
    return (
      <CommentThread
        saveKeys={SAVE_KEYS}
        startLine={anchor.startLine}
        endLine={anchor.endLine}
        body={comment.body}
        isOutdated={anchor.isOutdated}
        onSave={(body) => editReviewComment(threadId, comment.id, body)}
        onDelete={() => orSayWhy(deleteReviewComment(threadId, comment.id))}
      />
    );
  }

  return (
    <FileEditorFrame
      name={activeFile.name}
      content={activeFile.content}
      preview={isMarkdown ? "markdown" : isSvg ? "svg" : null}
      mode={mode}
      onModeChange={switchView}
      // An HTML file's preview is a tab of its own, in the side panel.
      onOpenPreview={
        isHtmlFile(path) ? () => openPreviewTab({ path }) : undefined
      }
      // Its relative links resolve against the file's own folder.
      linkBase={folderOf(activeFile.path)}
      width={transcriptWidth}
      isDeleted={!!activeFile.deleted}
      hasChanged={activeFile.otherVersion !== undefined}
      onSave={() => orSayWhy(saveFile(path))}
      onOverwrite={() => orSayWhy(saveFile(path, true))}
      onDiscard={() => orSayWhy(discardEdits(path))}
      editorRef={containerRef}
      previewRef={previewRef}
    >
      {[...hosts].map(([id, el]) => createPortal(commentThreadFor(id), el, id))}
    </FileEditorFrame>
  );
}
