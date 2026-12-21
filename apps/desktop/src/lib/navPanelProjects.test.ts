import { describe, expect, it } from "vitest";
import {
  MAX_VISIBLE_PROJECTS,
  splitNavPanelProjects,
} from "./navPanelProjects";

const project = (path: string) => ({ path, name: path });
const paths = (list: { path: string }[]) => list.map((p) => p.path);

// Projects in their usual (added) order, with when each was last opened.
function setup(lastOpened: Record<string, number>) {
  const projects = Object.keys(lastOpened).map(project);
  const recency = (path: string) => lastOpened[path] ?? 0;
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
    expect(paths(split.visible)).toEqual(["a", "b", "c", "d", "e"]);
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
    expect(paths(split.visible)).toEqual(["a", "c", "d", "f", "g"]);
    // …and the rest most recent first.
    expect(paths(split.more)).toEqual(["e", "b"]);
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
    expect(paths(before.more)).toEqual(["f"]);

    // Opening `f` makes it the open project and stamps it.
    lastOpened.f = 6;
    const after = splitNavPanelProjects(
      projects,
      (p) => lastOpened[p] ?? 0,
      "f",
    );
    expect(paths(after.visible)).toEqual(["b", "c", "d", "e", "f"]);
    expect(paths(after.more)).toEqual(["a"]);
  });

  it("keeps the open project visible before its timestamp arrives", () => {
    const { projects, recency } = setup({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 0 });
    const split = splitNavPanelProjects(projects, recency, "f");
    expect(paths(split.visible)).toContain("f");
    expect(paths(split.more)).toEqual(["a"]);
  });

  it("does not reorder visible rows when switching between them", () => {
    const lastOpened: Record<string, number> = { a: 1, b: 2, c: 3 };
    const projects = Object.keys(lastOpened).map(project);
    lastOpened.a = 99;
    const split = splitNavPanelProjects(projects, (p) => lastOpened[p], "a");
    expect(paths(split.visible)).toEqual(["a", "b", "c"]);
  });

  it("never lists a project twice and keeps every one reachable", () => {
    const projects = ["a", "b", "a", "c", "d", "e", "f", "g", "b"].map(project);
    const split = splitNavPanelProjects(projects, () => 0, null);
    const all = [...paths(split.visible), ...paths(split.more)];
    expect(new Set(all).size).toBe(all.length);
    expect(new Set(all)).toEqual(new Set(["a", "b", "c", "d", "e", "f", "g"]));
    expect(split.visible.length).toBe(5);
  });
});
