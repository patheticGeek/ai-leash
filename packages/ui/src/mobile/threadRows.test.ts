import {
  applyHostMessage,
  EMPTY_REMOTE_STATE,
  pushedLists,
  type RemoteThread,
} from "@ai-leash/core/remote";
import type { Thread } from "@ai-leash/core/types";
import { navLists, navProjectSplit } from "@ai-leash/core/workspace";
import { expect, it } from "vitest";
import { threadLists } from "./threadRows";

// The same workspace in the desktop's nav panel and, sent as the desktop does
// (`hub.rs`), on the phone.
const projects = [
  // In the user's order: neither by name, nor when it was opened or created.
  { id: "/code/studio", name: "studio", lastOpened: 10 },
  { id: "/code/blog", name: "My blog", lastOpened: 70 },
  { id: "/code/app", name: "app", lastOpened: 30 },
  { id: "/tmp/try", name: "try", lastOpened: 20 },
  { id: "/code/docs", name: "docs", lastOpened: 60 },
  { id: "/code/shop", name: "shop", lastOpened: 50 },
  { id: "/code/empty", name: "empty", lastOpened: 40 },
];
// Only its thread knows of it: the user's list doesn't have it.
const forgotten = { id: "/old/site", name: "site", lastOpened: 65 };
const everywhere = [...projects, forgotten];

const threads = everywhere
  .filter((p) => p.name !== "empty")
  .map((project, i) => ({
    id: `t${i}`,
    projectId: project.id,
    updatedAt: 100 - i,
  }));

function desktop() {
  const lists = navLists(threads, projects, "all", (id) =>
    id.replace(/.*\//, ""),
  );
  const lastOpened = new Map(everywhere.map((p) => [p.id, p.lastOpened]));
  return { lists, split: navProjectSplit(lists, lastOpened, "/code/blog") };
}

function phone() {
  const listed = desktop().lists.projects;
  const state = applyHostMessage(EMPTY_REMOTE_STATE, {
    type: "snapshot",
    projects: listed.map(({ id, name }) => ({
      id,
      name,
      lastOpenedAt: everywhere.find((p) => p.id === id)?.lastOpened ?? 0,
    })),
    threads: threads.map(
      ({ id, projectId, updatedAt }): RemoteThread => ({
        id,
        title: id,
        projectId,
        projectName: listed.find((p) => p.id === projectId)?.name ?? null,
        taskNumber: null,
        state: "idle",
        runningSince: null,
        lastReplyAt: null,
        updatedAt,
      }),
    ),
    prompts: [],
  });
  return threadLists(
    { ...pushedLists(state), prompts: [] },
    { layout: "project", taskThreads: "all" },
  );
}

const names = (list: readonly { name: string }[]) => list.map((p) => p.name);

it("lists projects in the nav panel's order, by its names", () => {
  const { split } = desktop();
  const { projects, moreProjects } = phone();
  expect(names(projects)).toEqual(names(split.visible));
  expect(names(moreProjects)).toEqual(names(split.more));
  expect(names(projects)).toEqual(["My blog", "docs", "shop", "empty", "site"]);
  expect(names(moreProjects)).toEqual(["app", "try", "studio"]);
});

it("lists done threads apart, of every project", () => {
  const done = (id: string, updatedAt: number): Thread => ({
    id,
    title: id,
    state: "idle",
    updatedAt,
    isDone: true,
  });
  const lists = threadLists(
    {
      projects: [],
      threads: [
        done("b", 20),
        { ...done("a", 30), state: "running" },
        { ...done("c", 5), isDone: undefined },
      ],
      prompts: [],
    },
    { layout: "flat", taskThreads: "all" },
  );
  expect(lists.threads.map((t) => t.id)).toEqual(["c"]);
  expect(lists.done.map((t) => [t.id, t.status])).toEqual([
    ["a", "running"],
    ["b", "idle"],
  ]);
});

it("shows the project's branch for a thread in its main checkout", () => {
  const thread = (id: string, more: Partial<Thread> = {}): Thread => ({
    id,
    title: id,
    projectId: "p",
    state: "idle",
    updatedAt: 1,
    ...more,
  });
  const lists = threadLists(
    {
      projects: [{ id: "p", name: "app", lastOpenedAt: 1, branch: "main" }],
      threads: [
        thread("main-checkout"),
        thread("worktree", { worktreePath: "/w/fix", branch: "fix" }),
      ],
      prompts: [],
    },
    { layout: "flat", taskThreads: "all" },
  );
  const branchOf = (id: string) =>
    lists.threads.find((row) => row.id === id)?.branch;
  expect(branchOf("main-checkout")).toBe("main");
  expect(branchOf("worktree")).toBe("fix");
});
