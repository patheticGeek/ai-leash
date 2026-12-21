import { Banner } from "@astryxdesign/core/Banner";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { VStack } from "@astryxdesign/core/Stack";
import {
  colorVars,
  radiusVars,
  shadowVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import {
  Annotation,
  Compartment,
  EditorState,
  type Extension,
} from "@codemirror/state";
import * as stylex from "@stylexjs/stylex";
import { basicSetup, EditorView } from "codemirror";
import { Code, Eye } from "lucide-react";
import {
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  isMarkdownFile,
  languageForFile,
  markdownWithFences,
} from "../../../lib/codeLanguages";
import { codeTheme, markdownTheme } from "../../../lib/codeTheme";
import { isSvgFile } from "../../../lib/fileKinds";
import { folderOf } from "../../../lib/markdownLinks";
import { reviewCommentsFor, useAppStore } from "../../../store";
import type { FileViewMode } from "../../../store/projectSlice";
import ImageView from "../../../ui/ImageView";
import Markdown from "../../../ui/Markdown";
import { LinkBaseContext } from "../../../ui/markdownContexts";
import CommentThread from "../../review/CommentThread";
import {
  anchorComment,
  linesOf,
  type ReviewComment,
} from "../../review/reviewComments";
import {
  type CommentThreadHosts,
  type CommentThreadSpec,
  reviewExtension,
  showCommentThreads,
} from "../../review/reviewEditor";

const styles = stylex.create({
  host: {
    position: "relative",
    height: "100%",
    minHeight: 0,
    overflow: "hidden",
  },
  // The Preview/Source switch floats over the content's top-right corner,
  // clear of its scrollbar, rather than taking a toolbar row. Its track is
  // translucent, so it gets a solid backing to stay legible over text.
  toggle: {
    position: "absolute",
    top: spacingVars["--spacing-2"],
    right: spacingVars["--spacing-4"],
    zIndex: 1,
    backgroundColor: colorVars["--color-background-popover"],
    borderRadius: radiusVars["--radius-element"],
    boxShadow: shadowVars["--shadow-low"],
  },
  pane: { flexGrow: 1, flexBasis: 0, minHeight: 0, overflow: "hidden" },
  // Kept mounted while the Preview shows, so its cursor, undo history and
  // comment threads survive the switch.
  hidden: { display: "none" },
  // A plain scrolling box, not `ScrollableArea`, which ignores a `scrollTop`
  // written before it has measured (see `ThreadEntryList`'s viewport).
  preview: {
    flexGrow: 1,
    flexBasis: 0,
    minHeight: 0,
    overflowY: "auto",
    // A document's margins: roomy, and in a wide pane (the centre) the text
    // keeps a readable line length, centred.
    paddingBlock: spacingVars["--spacing-6"],
    paddingInline: `max(${spacingVars["--spacing-6"]}, calc((100% - 80ch) / 2))`,
    // The app's chrome is unselectable (`index.css`); a document is
    // something you copy from.
    userSelect: "text",
  },
});

// How far down `el` is scrolled, 0–1.
function scrollFraction(el: HTMLElement): number {
  const max = el.scrollHeight - el.clientHeight;
  return max > 0 ? el.scrollTop / max : 0;
}

// A file's highlighting (`lib/codeLanguages.ts`): what the editor starts
// with, and the language still loading, if any — each loads the first time
// a file needs it, then is at hand for every later file.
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

// An SVG's Preview: the source as an image, so it follows edits as typed.
function svgDataUrl(source: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
}

// Marks the transaction that loads a newer copy of the file from disk
// (`reloadChangedFiles`) into the view, so it isn't taken for typing.
const fromDisk = Annotation.define<boolean>();

const NEW_THREAD = "new";

// One open file's editor — `path` is the tab's own file, not the store's
// `activePath`, since a file tab in each area can be showing at once.
export default function FileEditorTab({ path }: { path: string }) {
  const openFiles = useAppStore((s) => s.openFiles);
  const updateContent = useAppStore((s) => s.updateContent);
  const saveFile = useAppStore((s) => s.saveFile);
  // Review comments (`features/review/`) belong to the thread the
  // file is open in; a new thread has none until its first message.
  const threadId = useAppStore((s) => s.activeThreadId);
  const allComments = useAppStore((s) => reviewCommentsFor(s, threadId));
  const addReviewComment = useAppStore((s) => s.addReviewComment);
  const editReviewComment = useAppStore((s) => s.editReviewComment);
  const deleteReviewComment = useAppStore((s) => s.deleteReviewComment);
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
  const previewRef = useRef<HTMLDivElement>(null);
  // Where the view being left was scrolled to, to carry over on a switch.
  const carriedScroll = useRef<number | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const activeFile = openFiles.find((f) => f.path === path);
  // A restored tab mounts before its file's content has been read in.
  const loaded = !!activeFile;
  const content = activeFile?.content;

  // This file's comments where they sit in its current text.
  const comments = useMemo(
    () =>
      allComments
        .filter((c) => c.path === path)
        .map((comment) => ({
          comment,
          anchor: anchorComment(comment, content ?? ""),
        })),
    [allComments, path, content],
  );
  const commentThreads: CommentThreadSpec[] = comments.map(
    ({ comment, anchor }) => ({
      id: comment.id,
      startLine: anchor.startLine,
      endLine: anchor.endLine,
      isHighlighted: !anchor.outdated,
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

  function switchView(next: string) {
    if (next === mode || (next !== "preview" && next !== "source")) return;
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

  // Scoped to this tab rather than the window, so with a file tab open in
  // each area Ctrl+S saves the one being typed in.
  function onKeyDown(e: KeyboardEvent) {
    if ((e.metaKey || e.ctrlKey) && e.key === "s") {
      e.preventDefault();
      saveFile(path);
    }
  }

  function addComment(body: string) {
    if (!threadId || !picked || content === undefined) return;
    const comment: ReviewComment = {
      id: crypto.randomUUID(),
      path,
      startLine: picked.from,
      endLine: picked.to,
      snippet: linesOf(content, picked.from, picked.to),
      body,
      createdAt: Date.now(),
    };
    addReviewComment(threadId, comment);
    setPicked(null);
  }

  function commentThreadFor(id: string) {
    if (id === NEW_THREAD) {
      return (
        picked && (
          <CommentThread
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
        startLine={anchor.startLine}
        endLine={anchor.endLine}
        body={comment.body}
        isOutdated={anchor.outdated}
        onSave={(body) => editReviewComment(threadId, comment.id, body)}
        onDelete={() => deleteReviewComment(threadId, comment.id)}
      />
    );
  }

  return (
    <VStack onKeyDown={onKeyDown} xstyle={styles.host}>
      {activeFile?.deleted && (
        <Banner
          status="warning"
          container="section"
          title="Deleted from disk"
          description="This file was moved to the trash with unsaved edits. Saving writes it back."
        />
      )}
      <VStack
        ref={containerRef}
        xstyle={[styles.pane, mode === "preview" && styles.hidden]}
      >
        {[...hosts].map(([id, el]) =>
          createPortal(commentThreadFor(id), el, id),
        )}
      </VStack>
      {mode === "preview" && isSvg && (
        <ImageView
          src={svgDataUrl(activeFile.content)}
          alt={activeFile.name}
          byteSize={new TextEncoder().encode(activeFile.content).length}
        />
      )}
      {mode === "preview" && isMarkdown && (
        <VStack
          ref={previewRef}
          role="group"
          aria-label="Preview"
          tabIndex={0}
          xstyle={styles.preview}
        >
          {/* Its relative links resolve against the file's own folder. */}
          <LinkBaseContext.Provider value={folderOf(activeFile.path)}>
            <Markdown content={activeFile.content} isDocument />
          </LinkBaseContext.Provider>
        </VStack>
      )}
      {(isMarkdown || isSvg) && (
        <VStack xstyle={styles.toggle}>
          <SegmentedControl
            label="Show"
            size="sm"
            value={mode}
            onChange={switchView}
          >
            <SegmentedControlItem
              value="preview"
              label="Preview"
              icon={<Eye size={13} />}
            />
            <SegmentedControlItem
              value="source"
              label="Source"
              icon={<Code size={13} />}
            />
          </SegmentedControl>
        </VStack>
      )}
    </VStack>
  );
}
