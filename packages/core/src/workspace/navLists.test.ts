import { describe, expect, it } from "vitest";
import {
  MAX_VISIBLE_PROJECTS,
  type NavListThread,
  navLists,
  splitNavPanelProjects,
} from "./navLists.ts";

const project = (id: string) => ({ id, name: id });
const projectIds = (list: { id: string }[]) => list.map((p) => p.id);

// Projects in their usual (added) order, with when each was last opened.
function setup(lastOpened: Record<string, number>) {
  const projects = Object.keys(lastOpened).map(project);
  const recency = (id: string) => lastOpened[id] ?? 0;
  return { projects, recency };
}

describe("splitNavPanelProjects", () => {
  it("caps the visible set at five", () => {
    expect(MAX_VISIBLE_PROJECTS).toBe(5);
  });

  it("handles no projects", () => {
    expect(splitNavPanelProjects([], () => 0, null)).toEqual({
      visible: [],
      more: [],
    });
  });

  it("always shows a single project, even one never opened", () => {
    const { projects, recency } = setup({ a: 0 });
    expect(splitNavPanelProjects(projects, recency, null)).toEqual({
      visible: projects,
      more: [],
    });
  });

  it("shows exactly five with nothing behind More", () => {
    const { projects, recency } = setup({ a: 1, b: 2, c: 3, d: 4, e: 5 });
    const split = splitNavPanelProjects(projects, recency, "c");
    expect(projectIds(split.visible)).toEqual(["a", "b", "c", "d", "e"]);
    expect(split.more).toEqual([]);
  });

  it("pushes the least recent into More once there are six or more", () => {
    const { projects, recency } = setup({
      a: 10,
      b: 1,
      c: 30,
      d: 40,
      e: 2,
      f: 60,
      g: 70,
    });
    const split = splitNavPanelProjects(projects, recency, null);
    // Usual order kept among the five most recent…
    expect(projectIds(split.visible)).toEqual(["a", "c", "d", "f", "g"]);
    // …and the rest most recent first.
    expect(projectIds(split.more)).toEqual(["e", "b"]);
  });

  it("promotes a project opened from More, bumping the least recent", () => {
    const lastOpened: Record<string, number> = {
      a: 1,
      b: 2,
      c: 3,
      d: 4,
      e: 5,
      f: 0,
    };
    const projects = Object.keys(lastOpened).map(project);
    const before = splitNavPanelProjects(
      projects,
      (p) => lastOpened[p] ?? 0,
      "e",
    );
    expect(projectIds(before.more)).toEqual(["f"]);

    // Opening `f` makes it the open project and stamps it.
    lastOpened.f = 6;
    const after = splitNavPanelProjects(
      projects,
      (p) => lastOpened[p] ?? 0,
      "f",
    );
    expect(projectIds(after.visible)).toEqual(["b", "c", "d", "e", "f"]);
    expect(projectIds(after.more)).toEqual(["a"]);
  });

  it("keeps the open project visible before its timestamp arrives", () => {
    const { projects, recency } = setup({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 0 });
    const split = splitNavPanelProjects(projects, recency, "f");
    expect(projectIds(split.visible)).toContain("f");
    expect(projectIds(split.more)).toEqual(["a"]);
  });

  it("does not reorder visible rows when switching between them", () => {
    const lastOpened: Record<string, number> = { a: 1, b: 2, c: 3 };
    const projects = Object.keys(lastOpened).map(project);
    lastOpened.a = 99;
    const split = splitNavPanelProjects(projects, (p) => lastOpened[p], "a");
    expect(projectIds(split.visible)).toEqual(["a", "b", "c"]);
  });

  it("never lists a project twice and keeps every one reachable", () => {
    const projects = ["a", "b", "a", "c", "d", "e", "f", "g", "b"].map(project);
    const split = splitNavPanelProjects(projects, () => 0, null);
    const all = [...projectIds(split.visible), ...projectIds(split.more)];
    expect(new Set(all).size).toBe(all.length);
    expect(new Set(all)).toEqual(new Set(["a", "b", "c", "d", "e", "f", "g"]));
    expect(split.visible.length).toBe(5);
  });
});

describe("navLists", () => {
  const thread = (
    id: string,
    projectId: string | undefined,
    updatedAt: number,
    more: Partial<NavListThread> = {},
  ) => ({
    id,
    projectId,
    updatedAt,
    ...more,
  });
  const threads = [
    thread("old", "shop", 1),
    thread("task", "shop", 2, { taskId: "t1" }),
    thread("new", "shop", 5),
    thread("board", "shop", 9, { isBoard: true }),
    thread("loose", undefined, 4),
    thread("unknown", "blog-id", 3),
    thread("done", "shop", 8, { isDone: true }),
  ];
  const lists = (taskThreads: "all" | "top" | "hide") =>
    navLists(
      threads,
      [project("empty"), project("shop")],
      taskThreads,
      () => "blog",
    );
  const ids = (list: { id: string }[] | undefined) => list?.map((t) => t.id);

  it("lists open threads by last change, the board's as its project's", () => {
    const all = lists("all");
    expect(ids(all.flatThreads)).toEqual([
      "new",
      "loose",
      "unknown",
      "task",
      "old",
    ]);
    expect(ids(all.openByProject.get("shop"))).toEqual(["new", "task", "old"]);
    expect(ids(all.looseThreads)).toEqual(["loose"]);
    expect(ids(all.doneThreads)).toEqual(["done"]);
    expect(all.boardThreads.get("shop")?.id).toBe("board");
    expect(all.latestByProject.get("shop")).toBe(9);
  });

  it("keeps the projects' order, those only a thread knows last", () => {
    const known = [project("empty"), project("shop")];
    expect(lists("all").projects).toEqual([
      ...known,
      { id: "blog-id", name: "blog" },
    ]);
    expect(navLists(threads, known, "all").projects).toEqual(known);
  });

  it("puts task threads first, or leaves them out", () => {
    const top = lists("top");
    expect(ids(top.openByProject.get("shop"))).toEqual(["task", "new", "old"]);
    expect(ids(top.flatThreads)?.[0]).toBe("task");
    expect(ids(lists("hide").openByProject.get("shop"))).toEqual([
      "new",
      "old",
    ]);
  });
});
