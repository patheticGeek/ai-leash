import type { GitDiffFile } from "@ai-leash/core/types";
import {
  type CommentAnchor,
  type CommentTarget,
  diffCode,
  diffRows,
  type ReviewComment,
  rowsOfComment,
  targetOfRows,
} from "@ai-leash/core/workspace";
import { Icon } from "@astryxdesign/core/Icon";
import { ScrollableArea } from "@astryxdesign/core/ScrollableArea";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { Plus } from "lucide-react";
import {
  type PointerEvent,
  type ReactNode,
  useContext,
  useRef,
  useState,
} from "react";
import { CodeBlock } from "../primitives/CodeBlock";
import { TouchPromptsContext } from "../thread/promptContext";
import { CommentThread } from "./CommentThread";
import { DiffNumbers } from "./DiffNumbers";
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
  // A new comment the app is writing, its text so far (the web demo's
  // script). One a person starts is the view's own.
  draft?: {
    path: string;
    target: CommentTarget;
    body: string;
    onCancel: () => void;
  } | null;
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

// An open file's diff: every hunk, `@@` lines included, in one code block with
// no header, so the whole file scrolls as one. With `review`, its lines take
// comments as the file editor's do: a `+` beside the hovered line, clicked for
// that line or dragged for a range. A comment sits under its lines, between
// two code blocks that scroll sideways as one. On the phone
// (`TouchPromptsContext`) the lines have their numbers, which take the comments
// instead, and a comment on lines the diff leaves out is at its end.
export function DiffLines({
  file,
  review,
}: {
  file: GitDiffFile;
  review?: DiffReview;
}) {
  const rows = diffRows(file.hunks);
  const lines = diffCode(file.hunks).split("\n");
  const isTouch = useContext(TouchPromptsContext);
  const areaRef = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<ReturnType<typeof rowAt>>(null);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  // The lines picked for a comment not yet written.
  const [draft, setDraft] = useState<CommentTarget | null>(null);
  const canComment = review !== undefined && !review.isReadOnly;
  const touch = useLinePicker(areaRef, (from, to) => {
    if (canComment) setDraft(targetOfRows(rows, from, to) ?? draft);
  });

  function codeBlock(first: number, end: number, highlighted: number[]) {
    const block = (
      <CodeBlock
        key={`code-${first}`}
        data-first-row={first}
        code={lines.slice(first, end).join("\n")}
        isDiff
        path={file.path}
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
  if (!review) return codeBlock(0, lines.length, []);

  const highlighted = new Set<number>();
  const highlight = (at: { first: number; last: number } | null) => {
    for (let i = at?.first ?? 0; i <= (at?.last ?? -1); i++) {
      if (rows[i]?.kind !== "note") highlighted.add(i);
    }
  };

  // Each comment, after the row it goes under.
  const threads: { key: string; after: number; node: ReactNode }[] = [];
  for (const { comment, anchor } of review.comments) {
    if (comment.path !== file.path) continue;
    const at = rowsOfComment(rows, comment, anchor);
    if (!at && !isTouch) continue;
    if (!anchor.outdated) highlight(at);
    threads.push({
      key: comment.id,
      after: at?.last ?? rows.length - 1,
      node: (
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
  const written = review.draft?.path === file.path ? review.draft : null;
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
          onSave={(next) => review.onAdd(file.path, target, next)}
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
            const added = review.onAdd(file.path, draft, body);
            if (added) return added.then(() => setDraft(null));
            setDraft(null);
          }}
          onCancel={() => setDraft(null)}
        />
      ),
    });
  }
  const dragged = canComment ? (drag ?? touch.drag) : null;
  if (dragged) {
    const target = targetOfRows(rows, dragged.from, dragged.to);
    if (target) highlight(rowsOfComment(rows, target));
  }

  threads.sort((a, b) => a.after - b.after);
  const marked = [...highlighted];
  const parts: ReactNode[] = [];
  let next = 0;
  for (const { key, after, node } of threads) {
    if (after >= next) {
      parts.push(codeBlock(next, after + 1, marked));
      next = after + 1;
    }
    parts.push(
      <VStack key={key} xstyle={styles.thread}>
        {node}
      </VStack>,
    );
  }
  if (next < lines.length) parts.push(codeBlock(next, lines.length, marked));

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
    <ScrollableArea axis="inline" label="Diff" xstyle={styles.code}>
      {parts}
    </ScrollableArea>
  );
  if (isTouch) {
    return (
      <VStack ref={areaRef} gap={0} {...touch.handlers}>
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
