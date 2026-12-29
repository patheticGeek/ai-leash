/** One file of a git patch. */
export interface PatchFile {
  path: string;
  isNew: boolean;
  /** Its hunks, from the first `@@` on; empty for an empty file. */
  hunks: string;
}

// The files of a git patch, as `edit_files` writes one (`edit_files.rs`): a
// file keeps its name, so both sides of `diff --git a/x b/x` are the same.
export function patchFiles(patch: string): PatchFile[] {
  // Every line of a file's own text starts with its " ", "+" or "-".
  const parts = patch.split(/^diff --git a\//m).slice(1);
  return parts.map((part) => {
    const names = part.split("\n", 1)[0];
    const at = part.search(/^@@ /m);
    return {
      path: names.slice(0, (names.length - " b/".length) / 2),
      isNew: /^new file mode /m.test(at < 0 ? part : part.slice(0, at)),
      hunks: at < 0 ? "" : part.slice(at).trimEnd(),
    };
  });
}
