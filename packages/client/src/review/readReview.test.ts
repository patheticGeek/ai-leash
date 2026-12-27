import type { ReviewFile, ReviewLines } from "@ai-leash/core/types";
import { expect, it } from "vitest";
import { createFakeHost } from "../testing";
import { readReviewFiles, readReviewLines } from "./index";

const file = (path: string, version = "1"): ReviewFile => ({
  path,
  change: "modified",
  additions: 1,
  deletions: 0,
  version,
});
const checkout = { threadId: "t" };

it("puts the pages of the list together", async () => {
  const host = createFakeHost({
    "review.files": ({ cursor }) =>
      cursor
        ? { files: [file("b")] }
        : { files: [file("a")], base: "main", nextCursor: "2" },
  });
  const read = await readReviewFiles(host, checkout, "branch");
  expect(read.base).toBe("main");
  expect(read.files.map((f) => f.path)).toEqual(["a", "b"]);
});

it("reads a file's lines again if it's written meanwhile", async () => {
  const page = (version: string, text: string, next?: string): ReviewLines => ({
    file: file("a", version),
    hunks: [{ header: "@@ -1 +1 @@", text, isContinued: text === "+two" }],
    nextCursor: next,
  });
  let asked = 0;
  const host = createFakeHost({
    "review.file": ({ cursor }) => {
      const isFirstRead = asked++ < 2;
      if (!cursor) return page("2", "+one", "rest");
      return page(isFirstRead ? "3" : "2", "+two");
    },
  });
  const hunks = await readReviewLines(host, checkout, "branch", file("a"));
  expect(hunks).toEqual([{ header: "@@ -1 +1 @@", text: "+one\n+two" }]);
  expect(host.askedFor("review.file")).toHaveLength(4);
});
