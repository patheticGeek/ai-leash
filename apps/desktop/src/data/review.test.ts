import type { ReviewComment } from "@ai-leash/core/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { askedFor, request, tellAnew } from "../lib/fakeHost";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});
vi.mock("../lib/host", () => import("../lib/fakeHost"));

const { importOldReviewComments, readReviewComments } = await import(
  "./review"
);
const { LS_KEYS } = await import("../lib/localStorageKeys");

const lines = { startLine: 2, endLine: 3, snippet: "b\nc", body: "Why?" };

beforeEach(() => {
  storage.clear();
  request.mockReset().mockResolvedValue({});
});

it("reads a thread's comments as they are now", async () => {
  const comment: ReviewComment = {
    ...lines,
    id: "1",
    path: "a.ts",
    createdAtMs: 1,
    anchor: { startLine: 5, endLine: 6 },
  };
  tellAnew("review_comments", { comments: [comment] });
  expect(await readReviewComments("t")).toEqual([comment]);
  tellAnew("review_comments", { comments: [] });
  expect(await readReviewComments("t")).toEqual([]);
});

describe("the comments this window kept itself", () => {
  const old = { ...lines, id: "1", path: "/p/a.ts", createdAt: 7 };
  const keep = (value: unknown) =>
    storage.set(LS_KEYS.oldReviewComments, JSON.stringify(value));

  it("are handed over once", async () => {
    keep({ t: [old], u: [{ ...old, id: "2", isRemoved: true }] });
    await importOldReviewComments();
    await importOldReviewComments();
    const { createdAt, ...comment } = old;
    const kept = { ...comment, createdAtMs: createdAt };
    expect(askedFor("review.import_comments")).toEqual([
      {
        comments: [
          { ...kept, threadId: "t" },
          { ...kept, id: "2", isRemoved: true, threadId: "u" },
        ],
      },
    ]);
  });

  it("are handed over without those that aren't comments", async () => {
    const { body, ...noBody } = old;
    keep({
      t: [null, "?", noBody, { ...old, startLine: 0 }, old],
      u: { ...old, id: "2" },
      v: [
        { ...old, id: "3", endLine: 2.5 },
        { ...old, createdAt: "today" },
      ],
    });
    await importOldReviewComments();
    const [asked] = askedFor("review.import_comments");
    expect(asked).toMatchObject({
      comments: [{ id: "1", threadId: "t", body }],
    });
    expect((asked as { comments: unknown[] }).comments).toHaveLength(1);
    expect(storage.has(LS_KEYS.oldReviewComments)).toBe(false);
  });

  it("stay here if the host doesn't take them", async () => {
    keep({ t: [old] });
    request.mockRejectedValueOnce(new Error("The disk is full."));
    await expect(importOldReviewComments()).rejects.toThrow("full");
    expect(storage.has(LS_KEYS.oldReviewComments)).toBe(true);
  });
});
