// What a scene has changed so far, as the Diff tab shows it: the edits its
// thread has finished, run over the sample project's files.

import type { PanelEntry } from "@ai-leash/core/transcript";
import type { GitDiff, GitDiffFile } from "@ai-leash/core/types";
import { FILES } from "./files";

const CONTEXT = 3;

// A changed file's lines with their " "/"-"/"+" prefix: the longest common
// subsequence kept, the rest removed then added. The files are small.
function diffLines(before: string[], after: string[]): string[] {
  const common = Array.from({ length: before.length + 1 }, () =>
    new Array<number>(after.length + 1).fill(0),
  );
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      common[i][j] =
        before[i] === after[j]
          ? common[i + 1][j + 1] + 1
          : Math.max(common[i + 1][j], common[i][j + 1]);
    }
  }
  const lines: string[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      lines.push(` ${before[i]}`);
      i++;
      j++;
    } else if (
      i < before.length &&
      (j === after.length || common[i + 1][j] >= common[i][j + 1])
    ) {
      lines.push(`-${before[i++]}`);
    } else {
      lines.push(`+${after[j++]}`);
    }
  }
  return lines;
}

const toLines = (text: string) =>
  text === "" ? [] : text.replace(/\n$/, "").split("\n");

function fileDiff(
  path: string,
  before: string | undefined,
  after: string,
): GitDiffFile {
  const lines = diffLines(toLines(before ?? ""), toLines(after));
  const isChange = (line: string) => line[0] !== " ";
  const from = Math.max(0, lines.findIndex(isChange) - CONTEXT);
  const to = lines.findLastIndex(isChange) + CONTEXT + 1;
  // One hunk, from the first change to the last.
  const hunk = lines.slice(from, to);
  const count = (prefix: string) =>
    hunk.filter((line) => line[0] === prefix).length;
  const additions = count("+");
  const deletions = count("-");
  const kept = count(" ");
  const range = (length: number) => `${length === 0 ? 0 : from + 1},${length}`;
  return {
    path,
    origPath: null,
    change: before === undefined ? "untracked" : "modified",
    additions,
    deletions,
    isBinary: false,
    isTooLarge: false,
    staging: "unstaged",
    hunks: [
      {
        header: `@@ -${range(kept + deletions)} +${range(kept + additions)} @@`,
        text: hunk.join("\n"),
      },
    ],
  };
}

// A finished edit's file and what it makes of it; null for any other call.
// Both the native agent's tools (`edit_file`, `write_file`) and an ACP
// agent's say it the same way, but for the path's name.
function editOf(entry: PanelEntry) {
  if (entry.kind !== "tool" || entry.result === undefined) return null;
  const args = entry.args as Record<string, unknown>;
  const path = args.path ?? args.file_path;
  if (typeof path !== "string") return null;
  const { content, old_string: from, new_string: to } = args;
  if (typeof content === "string") return { path, apply: () => content };
  if (typeof from === "string" && typeof to === "string") {
    return {
      path,
      // As the tools do: text that isn't there is an error.
      apply: (text: string) => {
        if (!text.includes(from)) {
          throw new Error(`${path}: the edit's old_string isn't in the file`);
        }
        return text.replace(from, () => to);
      },
    };
  }
  return null;
}

// The files `entries` edited in `checkoutPath`, as they are now, by path in it.
export function textsOf(
  entries: readonly PanelEntry[],
  checkoutPath: string,
): Map<string, string> {
  const changed = new Map<string, string>();
  for (const entry of entries) {
    const edit = editOf(entry);
    if (!edit) continue;
    const path = edit.path.replace(`${checkoutPath}/`, "");
    changed.set(path, edit.apply(changed.get(path) ?? FILES[path] ?? ""));
  }
  return changed;
}

export function diffOf(
  entries: readonly PanelEntry[],
  checkoutPath: string,
): GitDiff {
  return {
    base: "main",
    files: [...textsOf(entries, checkoutPath)]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([path, text]) => ({
        ...fileDiff(path, FILES[path], text),
        path: `${checkoutPath}/${path}`,
      })),
  };
}
