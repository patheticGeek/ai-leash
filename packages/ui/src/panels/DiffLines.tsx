import type { GitDiffFile } from "@ai-leash/core/types";
import {
  type CommentAnchor,
  type CommentTarget,
  type DiffRow,
  diffCode,
  diffRows,
  type ReviewComment,
  rowsOfComment,
  targetOfRows,
} from "@ai-leash/core/workspace";
import { Icon } from "@astryxdesign/core/Icon";
import { ScrollableArea } from "@astryxdesign/core/ScrollableArea";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { Plus } from "lucide-react";
import {
  type PointerEvent,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { CodeBlock } from "../primitives/CodeBlock";
import { TouchPromptsContext } from "../thread/promptContext";
import { CommentThread } from "./CommentThread";
import { DiffNumbers } from "./DiffNumbers";
import { TouchComment } from "./TouchComment";
import type { TouchReview } from "./touchReview";
import { useLinePicker } from "./useLinePicker";

const styles = stylex.create({
  // CodeBlock pads its code (and bleeds its row tints) by `--spacing-4` on
  // each side; half that keeps a narrow side panel's diff on the code.
  // Scoped to these blocks, so the theme's spacing is untouched elsewhere.
  // (`minWidth: 0` just lets the block shrink in its column; it's here
  // because StyleX's types reject a style made only of a custom property.)
  tightCode: { "--spacing-4": spacingVars["--spacing-2"], minWidth: 0 },
  // Room at the start for the `+`.
  commentable: {
    position: "relative",
    paddingInlineStart: spacingVars["--spacing-4"],
  },
  gutter: {
    position: "absolute",
    insetBlock: 0,
    insetInlineStart: 0,
    width: spacingVars["--spacing-4"],
    cursor: "pointer",
    touchAction: "none",
  },
  // One sideways scroller for the whole file, so the code above and below a
  // comment moves together; each block is as wide as the longest line of all.
  code: { containerType: "inline-size" },
  // A comment is as wide as the scroller shows, and stays put as it scrolls.
  thread: { position: "sticky", insetInlineStart: 0, width: "100cqi" },
  // Lines a finger can tell apart: 24px each. It's a custom property alone,
  // hence the `minWidth`, as above.
  touch: { "--text-code-leading": "1.8462", minWidth: 0 },
  hunk: {
    paddingInline: spacingVars["--spacing-4"],
    paddingBlock: spacingVars["--spacing-2"],
  },
  plus: (top: number, height: number) => ({
    position: "absolute",
    top,
    height,
    width: "100%",
  }),
});

// Draft review comments on the diff's lines; the app keeps them.
export interface DiffReview {
  // Ctrl/⌘+Enter, as this platform writes it.
  saveKeys?: string;
  // They can be read, not written.
  isReadOnly?: boolean;
  // Each with where its lines are in the file now (a removed line's stay as
  // they were).
  comments: readonly { comment: ReviewComment; anchor: CommentAnchor }[];
  // A promise: the comment's box waits for it.
  onAdd: (
    path: string,
    target: CommentTarget,
    body: string,
  ) => void | Promise<void>;
  onEdit: (id: string, body: string) => void | Promise<void>;
  onDelete: (id: string) => void;
  // Set on the phone.
  touch?: TouchReview;
  // A new comment the app is writing, its text so far (the web demo's
  // script). One a person starts is the view's own.
  draft?: {
    path: string;
    target: CommentTarget;
    body: string;
    onCancel: () => void;
  } | null;
}

// Which lines a hunk is about, for where its `@@` line would be too much to
// read.
function hunkLabel(rows: readonly DiffRow[], hunk: number) {
  const own = rows.filter((r) => r.hunk === hunk && r.kind !== "note");
  const current = own.flatMap((r) => r.newLine ?? []);
  const lines =
    current.length > 0 ? current : own.flatMap((r) => r.oldLine ?? []);
  const first = lines[0] ?? 0;
  const last = lines[lines.length - 1] ?? 0;
  return first === last ? `Line ${first}` : `Lines ${first} to ${last}`;
}

// The row (0-based, over the whole file's diff) under a height on screen, and
// where it is. Read a gutter's width into the code, so it works from the gutter
// too: the row's own edge is outside the box CodeBlock clips a long diff to.
function rowAt(area: HTMLElement, clientY: number) {
  const box = area.getBoundingClientRect();
  const gutter = Number.parseFloat(getComputedStyle(area).paddingLeft);
  const line = area.ownerDocument
    .elementFromPoint(box.left + gutter * 2, clientY)
    ?.closest<HTMLElement>("[data-line]");
  const block = line?.closest<HTMLElement>("[data-first-row]");
  if (!line || !block || !area.contains(block)) return null;
  const { top, height } = line.getBoundingClientRect();
  return {
    row: Number(block.dataset.firstRow) + Number(line.dataset.line) - 1,
    top: top - box.top,
    height,
  };
}

// An open file's diff: every hunk, `@@` lines included.
export function DiffLines({
  file,
  review,
}: {
  file: GitDiffFile;
  review?: DiffReview;
}) {
  return (
    <CodeRows
      path={file.path}
      rows={diffRows(file.hunks)}
      lines={diffCode(file.hunks).split("\n")}
      isDiff
      review={review}
    />
  );
}

// A file's own lines, or some of them, from `firstLine` on. `marked` are the
// ones it was opened for.
export function FileLines({
  path,
  text,
  firstLine,
  marked,
  review,
}: {
  path: string;
  text: string;
  firstLine: number;
  marked?: { startLine: number; endLine: number };
  review?: DiffReview;
}) {
  const lines = text.split("\n");
  const isMarked = (line: number) =>
    marked !== undefined && line >= marked.startLine && line <= marked.endLine;
  return (
    <CodeRows
      path={path}
      rows={lines.map((line, i) => ({
        kind: "context",
        hunk: 0,
        newLine: firstLine + i,
        text: line,
      }))}
      lines={lines}
      marked={lines.flatMap((_, i) => (isMarked(firstLine + i) ? [i] : []))}
      review={review}
    />
  );
}

// Lines in one code block with no header, so the whole file scrolls as one.
// With `review`, they take comments as the file editor's do: a `+` beside the hovered line, clicked for
// that line or dragged for a range. A comment sits under its lines, between
// two code blocks that scroll sideways as one. On the phone
// (`TouchPromptsContext`) the lines have their numbers, which take the comments
// instead (`review.touch` has them written), and a comment on lines the diff
// leaves out is at its end.
function CodeRows({
  path,
  rows,
  lines,
  isDiff = false,
  marked = [],
  review,
}: {
  path: string;
  rows: readonly DiffRow[];
  // As they're written, one for each row.
  lines: readonly string[];
  isDiff?: boolean;
  // Rows that stand out anyway.
  marked?: readonly number[];
  review?: DiffReview;
}) {
  const isTouch = useContext(TouchPromptsContext);
  const areaRef = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<ReturnType<typeof rowAt>>(null);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  // The lines picked for a comment not yet written.
  const [draft, setDraft] = useState<CommentTarget | null>(null);
  const canComment = review !== undefined && !review.isReadOnly;
  const touch = useLinePicker(areaRef, (from, to) => {
    if (!canComment || !targetOfRows(rows, from, to)) return;
    review.touch?.onPick({
      path,
      rows,
      from: Math.min(from, to),
      to: Math.max(from, to),
    });
  });
  const lit = review?.touch?.picked;
  const picked = lit?.path === path ? lit : null;
  // In view over the sheet its comment is written in, and over the keyboard.
  const { from: pickedFrom, to: pickedTo } = picked ?? {};
  useEffect(() => {
    if (pickedFrom === undefined) return;
    const show = () =>
      areaRef.current
        ?.querySelector(`[data-diff-row="${pickedTo}"]`)
        ?.scrollIntoView({ block: "nearest" });
    show();
    window.addEventListener("resize", show);
    return () => window.removeEventListener("resize", show);
  }, [pickedFrom, pickedTo]);

  function codeBlock(first: number, end: number, highlighted: number[]) {
    const block = (
      <CodeBlock
        key={`code-${first}`}
        data-first-row={first}
        code={lines.slice(first, end).join("\n")}
        isDiff={isDiff}
        path={path}
        highlightLines={highlighted
          .filter((row) => row >= first && row < end)
          .map((row) => row - first + 1)}
        hasLanguageLabel={false}
        hasCopyButton={false}
        size="sm"
        container="section"
        width="100%"
        xstyle={styles.tightCode}
      />
    );
    if (!isTouch) return block;
    return (
      <HStack key={`code-${first}`} gap={0}>
        <DiffNumbers
          rows={rows}
          first={first}
          end={end}
          picked={new Set(highlighted)}
          isPickable={canComment}
        />
        <StackItem size="fill">{block}</StackItem>
      </HStack>
    );
  }
  if (!review) return codeBlock(0, lines.length, [...marked]);

  const highlighted = new Set(marked);
  const highlight = (at: { first: number; last: number } | null) => {
    for (let i = at?.first ?? 0; i <= (at?.last ?? -1); i++) {
      if (rows[i]?.kind !== "note") highlighted.add(i);
    }
  };

  // Each comment, after the row it goes under.
  const threads: {
    key: string;
    after: number;
    node: ReactNode;
    // Of the one that follows.
    isInRowsPlace?: boolean;
  }[] = [];
  for (const { comment, anchor } of review.comments) {
    if (comment.path !== path) continue;
    const at = rowsOfComment(rows, comment, anchor);
    if (!at && !isTouch) continue;
    if (!anchor.outdated) highlight(at);
    threads.push({
      key: comment.id,
      after: at?.last ?? rows.length - 1,
      node: isTouch ? (
        <TouchComment
          startLine={anchor.startLine}
          endLine={anchor.endLine}
          isRemoved={comment.isRemoved}
          isOutdated={anchor.outdated}
          body={comment.body}
          onOpen={
            review.isReadOnly
              ? undefined
              : () => review.touch?.onOpenComment(comment.id)
          }
        />
      ) : (
        <CommentThread
          saveKeys={review.saveKeys}
          startLine={anchor.startLine}
          endLine={anchor.endLine}
          isRemoved={comment.isRemoved}
          isOutdated={anchor.outdated}
          body={comment.body}
          isReadOnly={review.isReadOnly}
          onSave={(body) => review.onEdit(comment.id, body)}
          onDelete={() => review.onDelete(comment.id)}
        />
      ),
    });
  }
  const written = review.draft?.path === path ? review.draft : null;
  if (written) {
    const { target, body, onCancel } = written;
    const at = rowsOfComment(rows, target);
    highlight(at);
    threads.push({
      key: "written",
      after: at?.last ?? rows.length - 1,
      node: (
        <CommentThread
          saveKeys={review.saveKeys}
          startLine={target.startLine}
          endLine={target.endLine}
          isRemoved={target.isRemoved}
          draft={body}
          onSave={(next) => review.onAdd(path, target, next)}
          onCancel={onCancel}
        />
      ),
    });
  }
  if (draft) {
    const at = rowsOfComment(rows, draft);
    highlight(at);
    threads.push({
      key: "new",
      // If an edit took its lines out of the diff meanwhile, what's been typed
      // stays, at the end.
      after: at?.last ?? rows.length - 1,
      node: (
        <CommentThread
          saveKeys={review.saveKeys}
          startLine={draft.startLine}
          endLine={draft.endLine}
          isRemoved={draft.isRemoved}
          onSave={(body) => {
            const added = review.onAdd(path, draft, body);
            if (added) return added.then(() => setDraft(null));
            setDraft(null);
          }}
          onCancel={() => setDraft(null)}
        />
      ),
    });
  }
  const dragged = canComment ? (drag ?? touch.drag ?? picked) : null;
  if (dragged) {
    const target = targetOfRows(rows, dragged.from, dragged.to);
    if (target) highlight(rowsOfComment(rows, target));
  }

  // A hunk's own line gives way to what it says.
  if (isTouch && isDiff) {
    rows.forEach((row, at) => {
      if (row.kind !== "note" || rows[at - 1]?.hunk === row.hunk) return;
      threads.push({
        key: `hunk-${row.hunk}`,
        after: at - 1,
        isInRowsPlace: true,
        node: (
          <Text type="supporting" color="secondary" xstyle={styles.hunk}>
            {hunkLabel(rows, row.hunk)}
          </Text>
        ),
      });
    });
  }
  threads.sort((a, b) => a.after - b.after);
  const all = [...highlighted];
  const parts: ReactNode[] = [];
  let next = 0;
  for (const { key, after, node, isInRowsPlace } of threads) {
    if (after >= next) {
      parts.push(codeBlock(next, after + 1, all));
      next = after + 1;
    }
    parts.push(
      <VStack key={key} xstyle={styles.thread}>
        {node}
      </VStack>,
    );
    if (isInRowsPlace) next = after + 2;
  }
  if (next < lines.length) parts.push(codeBlock(next, lines.length, all));

  function onPointerMove(e: PointerEvent) {
    const at = areaRef.current && rowAt(areaRef.current, e.clientY);
    if (drag) {
      if (at && at.row !== drag.to) setDrag({ ...drag, to: at.row });
      return;
    }
    const isLine = at && rows[at.row]?.kind !== "note";
    if (!isLine) setHovered(null);
    else if (at.row !== hovered?.row || at.top !== hovered.top) setHovered(at);
  }

  const code = (
    <ScrollableArea
      axis="inline"
      label={isDiff ? "Diff" : "File"}
      xstyle={styles.code}
    >
      {parts}
    </ScrollableArea>
  );
  if (isTouch) {
    return (
      <VStack ref={areaRef} gap={0} xstyle={styles.touch} {...touch.handlers}>
        {code}
      </VStack>
    );
  }
  return (
    <VStack
      ref={areaRef}
      gap={0}
      xstyle={styles.commentable}
      onPointerMove={onPointerMove}
      onPointerLeave={() => setHovered(null)}
    >
      <VStack
        xstyle={styles.gutter}
        data-diff-gutter=""
        onPointerDown={(e) => {
          const at = areaRef.current && rowAt(areaRef.current, e.clientY);
          if (e.button !== 0 || !at || rows[at.row]?.kind === "note") return;
          // Keeps focus and any selection as they are while dragging.
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag({ from: at.row, to: at.row });
        }}
        onPointerUp={(e) => {
          if (!drag) return;
          // Where it was let go: the last move may not have rendered yet.
          const at = areaRef.current && rowAt(areaRef.current, e.clientY);
          setDraft(targetOfRows(rows, drag.from, at?.row ?? drag.to));
          setDrag(null);
          setHovered(null);
        }}
        onPointerCancel={() => setDrag(null)}
      >
        {hovered && (
          <VStack
            hAlign="center"
            vAlign="center"
            xstyle={styles.plus(hovered.top, hovered.height)}
          >
            <Icon icon={Plus} size="xsm" color="accent" />
          </VStack>
        )}
      </VStack>
      {code}
    </VStack>
  );
}
