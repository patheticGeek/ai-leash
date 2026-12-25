import type { TopicHandlers } from "@ai-leash/core/host";
import type { Project, ProjectList, ProjectsEvent } from "@ai-leash/core/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});

const project = (name: string): Project => ({
  id: `id-${name}`,
  rootPath: `/code/${name}`,
  name,
  lastOpenedAt: 1,
});

let follower: TopicHandlers<ProjectList, ProjectsEvent>;
const request = vi.fn(async (method: string, _params: object) =>
  method === "projects.add" ? { project: project("new") } : {},
);
const subscribe = vi.fn((_topic, _params, handlers: typeof follower) => {
  follower = handlers;
  handlers.onState({ projects: [project("shop")] });
  return () => {};
});
vi.mock("../lib/host", () => ({ host: { request, subscribe } }));

const { addProject, bootProjects, getProjects, openProject, removeProject } =
  await import("./projects");

const names = () => getProjects().map((p) => p.name);

describe("the project list", () => {
  beforeEach(async () => {
    storage.clear();
    request.mockClear();
    await bootProjects();
    request.mockClear();
  });

  it("is the host's, as it is now", () => {
    expect(names()).toEqual(["shop"]);
    follower.onEvents([
      { type: "changed", projects: [] },
      { type: "changed", projects: [project("blog"), project("shop")] },
      { type: "unknown" },
    ]);
    expect(names()).toEqual(["blog", "shop"]);
  });

  it("opens one it has by its id, and adds one it hasn't", async () => {
    expect(await openProject("/code/shop")).toBe("id-shop");
    expect(request.mock.calls).toEqual([
      ["projects.open", { projectId: "id-shop" }],
    ]);
    request.mockClear();
    expect(await openProject("/code/new")).toBe("id-new");
    expect(request.mock.calls).toEqual([
      ["projects.add", { rootPath: "/code/new" }],
      ["projects.open", { projectId: "id-new" }],
    ]);
  });

  it("adds and removes by folder", async () => {
    expect(await addProject("/code/new")).toBe("id-new");
    await removeProject("/code/shop");
    await removeProject("/code/elsewhere");
    expect(request.mock.calls.slice(1)).toEqual([
      ["projects.remove", { projectId: "id-shop" }],
    ]);
  });
});

describe("a window's own list from 0.2", () => {
  const KEY = "ai-leash:recentProjects";
  const old = JSON.stringify([
    { path: "/code/shop", name: "shop" },
    { path: "/code/blog", name: "blog" },
  ]);

  beforeEach(() => {
    storage.clear();
    storage.set(KEY, old);
    request.mockClear();
  });

  it("goes to the host once", async () => {
    await bootProjects();
    await bootProjects();
    expect(request.mock.calls).toEqual([
      ["projects.import", { rootPaths: ["/code/shop", "/code/blog"] }],
    ]);
    expect(storage.has(KEY)).toBe(false);
  });

  it("stays for the next start when the host can't take it", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    request.mockRejectedValueOnce(new Error("no"));
    await bootProjects();
    expect(storage.get(KEY)).toBe(old);
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});
