import type {
  ReviewAnchor,
  ReviewComment,
  ReviewHunk,
} from "../types/index.ts";

// A file's diff as rows, one per line shown (each hunk's `@@` line, then its
// lines), so a review comment can be left on some and found again.

export interface DiffRow {
  // "note": the `@@` line, or git's "\ No newline at end of file".
  kind: "added" | "removed" | "context" | "note";
  // Which hunk it's in.
  hunk: number;
  // 1-based, on the sides it's on: the old file's line, the current file's.
  oldLine?: number;
  newLine?: number;
  // Without its ` `/`+`/`-` prefix.
  text: string;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)/;

/** A file's hunks from the pages they came in: one that a page ended in the
 * middle of is whole again. */
export function joinHunks(
  pages: readonly (readonly ReviewHunk[])[],
): ReviewHunk[] {
  const whole: ReviewHunk[] = [];
  for (const { header, text, isContinued } of pages.flat()) {
    const last = whole.at(-1);
    if (isContinued && last) last.text += `\n${text}`;
    else whole.push({ header, text });
  }
  return whole;
}

export function diffCode(hunks: readonly ReviewHunk[]): string {
  return hunks.map((h) => `${h.header}\n${h.text}`).join("\n");
}

// In step with `diffCode`'s lines.
export function diffRows(hunks: readonly ReviewHunk[]): DiffRow[] {
  return hunks.flatMap(({ header, text }, hunk): DiffRow[] => {
    const start = HUNK_HEADER.exec(header);
    let oldLine = Number(start?.[1] ?? 1);
    let newLine = Number(start?.[2] ?? 1);
    const lines = text.split("\n").map((line): DiffRow => {
      const row = { hunk, text: line.slice(1) };
      if (line.startsWith("+")) {
        return { ...row, kind: "added", newLine: newLine++ };
      }
      if (line.startsWith("-")) {
        return { ...row, kind: "removed", oldLine: oldLine++ };
      }
      if (line.startsWith("\\")) return { ...row, kind: "note" };
      return {
        ...row,
        kind: "context",
        oldLine: oldLine++,
        newLine: newLine++,
      };
    });
    return [{ kind: "note", hunk, text: header }, ...lines];
  });
}

// What a comment is about, before it's written.
export type CommentTarget = Pick<
  ReviewComment,
  "startLine" | "endLine" | "snippet" | "isRemoved"
>;

// The lines a comment on rows `from`..`to` (either order) is about, within
// the hunk it started in: the file's current lines among them, or, when they
// are all removed ones, those. Null on an `@@` line.
export function targetOfRows(
  rows: readonly DiffRow[],
  from: number,
  to: number,
): CommentTarget | null {
  const start = rows[from];
  if (!start || start.kind === "note") return null;
  const picked = rows
    .slice(Math.min(from, to), Math.max(from, to) + 1)
    .filter((r) => r.hunk === start.hunk && r.kind !== "note");
  const current = picked.filter((r) => r.newLine !== undefined);
  const isRemoved = current.length === 0;
  const lines = isRemoved ? picked : current;
  const numbers = lines.map((r) => (isRemoved ? r.oldLine : r.newLine) ?? 0);
  return {
    startLine: Math.min(...numbers),
    endLine: Math.max(...numbers),
    snippet: lines.map((r) => r.text).join("\n"),
    ...(isRemoved && { isRemoved }),
  };
}

// The rows (first and last, inclusive) a comment sits on, or null when the
// diff doesn't show its lines. `anchor` is where its lines are in the current
// file; a removed line's comment is found by its text, nearest its old line.
export function rowsOfComment(
  rows: readonly DiffRow[],
  target: CommentTarget,
  anchor: ReviewAnchor = target,
): { first: number; last: number } | null {
  if (!target.isRemoved) {
    let first = -1;
    let last = -1;
    rows.forEach(({ newLine }, i) => {
      if (newLine === undefined) return;
      if (newLine < anchor.startLine || newLine > anchor.endLine) return;
      if (first < 0) first = i;
      last = i;
    });
    return first < 0 ? null : { first, last };
  }
  const want = target.snippet.split("\n");
  let best: number | null = null;
  const distance = (i: number) =>
    Math.abs((rows[i]?.oldLine ?? 0) - target.startLine);
  for (let i = 0; i + want.length <= rows.length; i++) {
    const isMatch = want.every((text, j) => {
      const row = rows[i + j];
      return row?.kind === "removed" && row.text === text;
    });
    if (isMatch && (best === null || distance(i) < distance(best))) best = i;
  }
  return best === null ? null : { first: best, last: best + want.length - 1 };
}
