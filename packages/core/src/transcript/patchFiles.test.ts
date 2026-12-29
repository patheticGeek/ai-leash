import { expect, test } from "vitest";
import { patchFiles } from "./patchFiles.ts";

test("a patch is read file by file", () => {
  const patch = [
    "diff --git a/src/a b.ts b/src/a b.ts",
    "--- a/src/a b.ts",
    "+++ b/src/a b.ts",
    "@@ -1 +1,2 @@",
    " diff --git a/x b/x",
    "+new file mode 100644",
    "diff --git a/empty.txt b/empty.txt",
    "new file mode 100644",
    "",
  ].join("\n");
  expect(patchFiles(patch)).toEqual([
    {
      path: "src/a b.ts",
      isNew: false,
      hunks: "@@ -1 +1,2 @@\n diff --git a/x b/x\n+new file mode 100644",
    },
    { path: "empty.txt", isNew: true, hunks: "" },
  ]);
  expect(patchFiles("")).toEqual([]);
});
