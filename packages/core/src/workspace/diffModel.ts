import type { ReviewSource } from "../types/index.ts";

export type DiffSourceKind = Exclude<ReviewSource, "unknown">;

// The Diff tab's selector, in order. Staged and unstaged work share one
// source (each file says which it is): you usually want to see them
// together. A later "Last turn's edits" source is one more entry here and
// one more `ReviewSource`.
export const DIFF_SOURCES: {
  value: DiffSourceKind;
  label: string;
  emptyText: string;
}[] = [
  {
    value: "uncommitted",
    label: "Uncommitted changes",
    emptyText: "The working tree matches the last commit.",
  },
  {
    value: "branch",
    label: "Branch changes",
    emptyText: "This branch has no changes from the default branch.",
  },
];

export function isDiffSourceKind(value: unknown): value is DiffSourceKind {
  return DIFF_SOURCES.some((s) => s.value === value);
}
