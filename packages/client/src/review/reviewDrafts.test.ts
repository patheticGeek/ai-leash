import type { ReviewApi } from "@ai-leash/core/host";
import type { ReviewComment } from "@ai-leash/core/workspace";
import { expect, it } from "vitest";
import { createFakeHost } from "../testing";
import { createReviewDrafts } from "./index";

const comment = (n: number): ReviewComment => ({
  id: `c${n}`,
  path: "/code/a.ts",
  startLine: n,
  endLine: n,
  snippet: "x",
  body: `Comment ${n}`,
  createdAt: n,
});

const settle = () => new Promise((resolve) => setTimeout(resolve));

function follow(overrides: Partial<ReviewApi> = {}, n = 0) {
  const comments = Array.from({ length: n }, (_, i) => comment(i + 1));
  const host = createFakeHost({ comments: { t: comments } });
  const drafts = createReviewDrafts({ ...host.review, ...overrides });
  const seen: string[][] = [];
  const bodies = () => drafts.getState("t").comments.map((c) => c.body);
  const close = drafts.subscribe("t", () => seen.push(bodies()));
  return { host, drafts, seen, bodies, close };
}

it("has what the host has, whoever changes it", async () => {
  const { host, drafts, bodies, close } = follow({}, 1);
  expect(drafts.getState("t").isLoaded).toBe(false);
  await settle();
  expect(bodies()).toEqual(["Comment 1"]);
  expect(drafts.getState("t").isLoaded).toBe(true);
  await host.review.addComment("t", comment(2));
  await settle();
  expect(bodies()).toEqual(["Comment 1", "Comment 2"]);
  // Back after a lost connection.
  host.data.comments.t = [comment(3)];
  host.miss();
  await settle();
  expect(bodies()).toEqual(["Comment 3"]);
  close();
  await host.review.addComment("t", comment(4));
  await settle();
  expect(bodies()).toEqual(["Comment 3"]);
});

it("shows a change once the host has it, and a deletion at once", async () => {
  const { host, drafts, bodies } = follow({}, 1);
  await settle();
  await drafts.add("t", comment(2));
  expect(bodies()).toEqual(["Comment 1", "Comment 2"]);
  await drafts.edit("t", "c1", "Better");
  expect(bodies()).toEqual(["Better", "Comment 2"]);
  const removed = drafts.remove("t", ["c2"]);
  expect(bodies()).toEqual(["Better"]);
  await removed;
  await settle();
  expect(bodies()).toEqual(["Better"]);
  expect(host.data.comments.t.map((c) => c.body)).toEqual(["Better"]);
});

it("leaves things as they were when a change fails, and says why", async () => {
  const fail = () => Promise.reject(new Error("That thread is gone."));
  const { drafts, bodies } = follow(
    { addComment: fail, editComment: fail, deleteComments: fail },
    2,
  );
  await settle();
  for (const change of [
    () => drafts.add("t", comment(3)),
    () => drafts.edit("t", "c1", "Better"),
    () => drafts.remove("t", ["c1"]),
  ]) {
    await expect(change()).rejects.toThrow("gone");
    expect(bodies()).toEqual(["Comment 1", "Comment 2"]);
  }
});

it("never shows an answer from before a change", async () => {
  let answer = (_: ReviewComment[]) => {};
  const { drafts, seen, bodies } = follow({
    listComments: () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  });
  await settle();
  const early = answer;
  const added = drafts.add("t", comment(1));
  early([]);
  await added;
  early([]);
  await settle();
  expect(bodies()).toEqual(["Comment 1"]);
  answer([comment(1)]);
  await settle();
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every((bodies) => bodies.length === 1)).toBe(true);
});

it("keeps what there was while the host can't be reached", async () => {
  const { host, drafts, bodies } = follow({}, 1);
  await settle();
  host.review.listComments = () => Promise.reject(new Error("No connection"));
  const offline = createReviewDrafts(host.review);
  offline.reload("t");
  await settle();
  expect(offline.getState("t")).toEqual({
    comments: [],
    isLoaded: false,
    error: "No connection",
  });
  expect(bodies()).toEqual(["Comment 1"]);
  expect(drafts.getState("t").error).toBeNull();
});
