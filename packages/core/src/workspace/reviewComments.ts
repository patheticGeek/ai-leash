import { mentionToken } from "../text/index.ts";
import type { ReviewAnchor, ReviewComment } from "../types/index.ts";

// Review comments: draft notes left on a file's lines, like a GitHub PR
// review, sent to the agent together as one thread message ("Send review").
// The host keeps them, and says where their lines are in the file as it's
// saved (`ReviewComment.anchor`). In the desktop's file editor that's
// `reviewEditor.ts` + `FileEditorTab`, in the Diff tab `DiffLines.tsx`; the
// composer's drawer is `ReviewDrawer.tsx`.

function sameLines(lines: string[], at: number, want: string[]): boolean {
  for (let i = 0; i < want.length; i++) {
    if (lines[at + i]?.trimEnd() !== want[i].trimEnd()) return false;
  }
  return true;
}

// Where a comment's lines are in `content`, as the host has it for the saved
// file (`crates/core/src/review.rs`): for text that isn't saved yet. Its own
// lines if they still hold the snippet, else the occurrence of the snippet
// nearest to where it was, else outdated at its original lines.
export function anchorComment(
  comment: Pick<ReviewComment, "startLine" | "endLine" | "snippet">,
  content: string,
): ReviewAnchor {
  const lines = content.split("\n");
  const want = comment.snippet.split("\n");
  const span = comment.endLine - comment.startLine;
  const original = comment.startLine - 1;
  if (sameLines(lines, original, want)) {
    return { startLine: comment.startLine, endLine: comment.endLine };
  }
  // A whitespace-only snippet would match anywhere; don't move it.
  if (comment.snippet.trim()) {
    let best = -1;
    for (let i = 0; i + want.length <= lines.length; i++) {
      if (
        sameLines(lines, i, want) &&
        (best < 0 || Math.abs(i - original) < Math.abs(best - original))
      ) {
        best = i;
      }
    }
    if (best >= 0) {
      return { startLine: best + 1, endLine: best + 1 + span };
    }
  }
  const last = Math.max(1, lines.length);
  const startLine = Math.min(comment.startLine, last);
  return {
    startLine,
    endLine: Math.min(startLine + span, last),
    isOutdated: true,
  };
}

// The text of lines `start..=end` (1-based) of `content`.
export function linesOf(content: string, start: number, end: number): string {
  return content
    .split("\n")
    .slice(start - 1, end)
    .join("\n");
}

export function lineLabel(start: number, end: number): string {
  return start === end ? `line ${start}` : `lines ${start}–${end}`;
}

// Whether a comment's file is inside the checkout (one outside it has its
// whole path), so it can be attached as an `@` mention.
function isInCheckout(path: string): boolean {
  return !/^([A-Za-z]:)?[\\/]/.test(path);
}

// The commented files a review mentions (attaches): those inside the
// checkout, by path relative to it, once each.
export function reviewMentions(comments: readonly ReviewComment[]): string[] {
  return [
    ...new Set(
      comments
        .filter((c) => !c.isRemoved)
        .map((c) => c.path)
        .filter(isInCheckout),
    ),
  ];
}

// A fence longer than any backtick run in `code`, so a snippet holding
// ``` can't close it early.
function fenceFor(code: string): string {
  const longest = Math.max(
    2,
    ...(code.match(/`+/g) ?? []).map((run) => run.length),
  );
  return "`".repeat(longest + 1);
}

function quoted(code: string): string {
  const fence = fenceFor(code);
  return `${fence}\n${code}\n${fence}`;
}

// The one message "Send review" posts. The host writes it (`message` in
// `crates/core/src/review.rs`, which does just the same); this is what's shown
// until it's there, and what the demo sends. Each comment as `@path:lines`
// and its text, grouped by file in the order they were left, then the
// overall note. The `@path:lines` token attaches the whole file once (#24,
// `crates/core/src/mentions.rs` drops the line range), so the code itself
// isn't quoted — except for an outdated comment (its lines say something
// else now), a removed line's (the file no longer has it) and a file outside
// the checkout (it can't be attached), which quote the code they're about.
// Plain markdown, so it reads the same to a native or an ACP agent.
export function formatReview(comments: readonly ReviewComment[], note: string) {
  const n = comments.length;
  const parts = [
    `Code review: ${n} comment${n === 1 ? "" : "s"}. Please address each one.${
      reviewMentions(comments).length > 0
        ? " The files are attached; line numbers are the file's current lines."
        : ""
    }`,
  ];
  const byFile = new Map<string, ReviewComment[]>();
  for (const c of comments) {
    byFile.set(c.path, [...(byFile.get(c.path) ?? []), c]);
  }
  let i = 0;
  for (const [path, fileComments] of byFile) {
    for (const { anchor, body, isRemoved, snippet } of fileComments) {
      i++;
      const attached = isInCheckout(path) && !isRemoved;
      const { startLine: start, endLine: end, isOutdated } = anchor;
      const where = attached
        ? `${mentionToken(path)}:${start === end ? start : `${start}-${end}`}`
        : `\`${path}\` ${isRemoved ? "removed " : ""}${lineLabel(start, end)}`;
      const note = isOutdated
        ? " (outdated: these lines have changed since; the quote is what they said)"
        : isRemoved
          ? " (no longer in the file; the quote is what was removed)"
          : "";
      const lines = [`### ${i}. ${where}${note}`];
      if (isOutdated || !attached) lines.push(quoted(snippet));
      lines.push(body.trim());
      parts.push(lines.join("\n"));
    }
  }
  if (note.trim()) parts.push(`### Overall\n${note.trim()}`);
  return parts.join("\n\n");
}
