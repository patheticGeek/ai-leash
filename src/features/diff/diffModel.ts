import type { GitDiffSource } from "../../lib/tauriApi";

export type DiffSourceKind = GitDiffSource["kind"];

// The Diff tab's selector, in order. A later "Last turn's edits" source is
// one more entry here and one more `DiffSource` variant in `git_diff.rs`.
export const DIFF_SOURCES: {
  value: DiffSourceKind;
  label: string;
  description: string;
  emptyText: string;
}[] = [
  {
    value: "uncommitted",
    label: "Uncommitted changes",
    description: "Staged and unstaged, plus new files, vs the last commit",
    emptyText: "The working tree matches the last commit.",
  },
  {
    value: "staged",
    label: "Staged changes",
    description: "Only what's staged for the next commit",
    emptyText: "Nothing is staged.",
  },
  {
    value: "branch",
    label: "Branch changes",
    description:
      "Everything since this branch left the default branch, uncommitted work included",
    emptyText: "This branch has no changes from the default branch.",
  },
];

export function isDiffSourceKind(value: unknown): value is DiffSourceKind {
  return DIFF_SOURCES.some((s) => s.value === value);
}

// The CodeBlock language for a file: its extension, which Astryx's
// tokenizer takes as an alias (`ts`, `rs`, `py`, …); anything it doesn't
// know renders as plain text.
const LANGUAGE_ALIASES: Record<string, string> = {
  mts: "ts",
  cts: "ts",
  mjs: "js",
  cjs: "js",
  jsonc: "json",
  htm: "html",
  mdx: "md",
};

export function diffLanguage(path: string): string {
  const base = path.slice(
    Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1,
  );
  if (base === "Dockerfile") return "dockerfile";
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return "plaintext";
  const ext = base.slice(dot + 1).toLowerCase();
  return LANGUAGE_ALIASES[ext] ?? ext;
}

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
