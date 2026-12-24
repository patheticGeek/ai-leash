import {
  applyHostMessage,
  EMPTY_REMOTE_STATE,
  type RemoteThread,
} from "@ai-leash/core/remote";
import { navLists, navProjectSplit } from "@ai-leash/core/workspace";
import { expect, it } from "vitest";
import { threadLists } from "./threadRows";

// The same workspace in the desktop's nav panel and, sent as the desktop does
// (`hub.rs`), on the phone.
const projects = [
  // In the user's order: neither by name, nor when it was opened or created.
  { path: "/code/studio", name: "studio", lastOpened: 10 },
  { path: "/code/blog", name: "My blog", lastOpened: 70 },
  { path: "/code/app", name: "app", lastOpened: 30 },
  { path: "/tmp/try", name: "try", lastOpened: 20 },
  { path: "/code/docs", name: "docs", lastOpened: 60 },
  { path: "/code/shop", name: "shop", lastOpened: 50 },
  { path: "/code/empty", name: "empty", lastOpened: 40 },
];
// Only its thread knows of it: the user's list doesn't have it.
const forgotten = { path: "/old/site", name: "site", lastOpened: 65 };
const everywhere = [...projects, forgotten];

const threads = everywhere
  .filter((p) => p.name !== "empty")
  .map(({ path }, i) => ({
    id: `t${i}`,
    projectRoot: path,
    role: null,
    taskId: null,
    done: false,
    updatedAt: 100 - i,
  }));

function desktop() {
  const lists = navLists(threads, projects, "all", (path) =>
    path.replace(/.*\//, ""),
  );
  const lastOpened = new Map(everywhere.map((p) => [p.path, p.lastOpened]));
  return { lists, split: navProjectSplit(lists, lastOpened, "/code/blog") };
}

function phone() {
  const idOf = (path: string) => `id of ${path}`;
  const listed = desktop().lists.projects;
  const state = applyHostMessage(EMPTY_REMOTE_STATE, {
    type: "snapshot",
    projects: listed.map(({ path, name }) => ({
      id: idOf(path),
      name,
      lastOpenedAt: everywhere.find((p) => p.path === path)?.lastOpened ?? 0,
    })),
    threads: threads.map(
      ({ id, projectRoot, updatedAt }): RemoteThread => ({
        id,
        title: id,
        projectId: idOf(projectRoot),
        projectName: listed.find((p) => p.path === projectRoot)?.name ?? null,
        taskNumber: null,
        state: "idle",
        runningSince: null,
        lastReplyAt: null,
        updatedAt,
      }),
    ),
    prompts: [],
  });
  return threadLists(state, { layout: "project", taskThreads: "all" });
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

it("has a done thread that runs once, as the list has it", () => {
  const done = (id: string, updatedAt: number): RemoteThread => ({
    id,
    title: id,
    projectId: null,
    projectName: null,
    taskNumber: null,
    state: "idle",
    runningSince: null,
    lastReplyAt: null,
    updatedAt,
    isDone: true,
  });
  const running = { ...done("a", 30), state: "running" as const };
  // Marked as not done since the done ones were loaded.
  const { isDone: _, ...back } = done("c", 5);
  const lists = threadLists(
    {
      projects: [],
      threads: [running, back],
      prompts: [],
      doneThreads: [done("b", 20), done("a", 10), done("c", 5)],
    },
    { layout: "flat", taskThreads: "all" },
  );
  expect(lists.threads.map((t) => t.id)).toEqual(["c"]);
  expect(lists.done.map((t) => [t.id, t.status])).toEqual([
    ["a", "running"],
    ["b", "idle"],
  ]);
});
