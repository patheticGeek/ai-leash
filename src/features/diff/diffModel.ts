import type { GitDiffSource } from "../../lib/tauriApi";

export type DiffSourceKind = GitDiffSource["kind"];

// The Diff tab's selector, in order. Staged and unstaged work share one
// source (each file says which it is): you usually want to see them
// together. A later "Last turn's edits" source is one more entry here and
// one more `DiffSource` variant in `git_diff.rs`.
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

// The CodeBlock language for a file: the editor's, by name and extension
// (`lib/codeLanguages.ts`), so the two never disagree.
export { codeBlockLanguageFor as diffLanguage } from "../../lib/codeLanguages";

// A path's file name, its checkout-relative folder ("" at the top) and its
// whole checkout-relative path, "/"-separated.
export function splitPath(
  checkoutPath: string,
  path: string,
): { name: string; dir: string; rel: string } {
  const rel = (
    path.startsWith(checkoutPath)
      ? path.slice(checkoutPath.length).replace(/^[/\\]/, "")
      : path
  ).replace(/\\/g, "/");
  const cut = rel.lastIndexOf("/");
  return {
    name: rel.slice(cut + 1),
    dir: cut > 0 ? rel.slice(0, cut) : "",
    rel,
  };
}
