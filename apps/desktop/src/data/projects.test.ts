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
const request = vi.fn(async (_method: string, _params: object) => ({}));
const subscribe = vi.fn((_topic, _params, handlers: typeof follower) => {
  follower = handlers;
  handlers.onState({ projects: [project("shop")] });
  return () => {};
});
vi.mock("../lib/host", () => ({ host: { request, subscribe } }));

const {
  bootProjects,
  getProjects,
  listenToProjects,
  projectAt,
  projectRootOf,
} = await import("./projects");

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

  it("tells who listens, once it's there to read", () => {
    const heard: string[][] = [];
    const stop = listenToProjects(() => heard.push(names()));
    follower.onEvents([{ type: "changed", projects: [project("blog")] }]);
    stop();
    follower.onEvents([{ type: "changed", projects: [] }]);
    expect(heard).toEqual([["blog"]]);
  });

  it("knows a project by its folder, and a thread's folder", () => {
    expect(projectAt("/code/shop")?.id).toBe("id-shop");
    expect(projectAt("/code/else")).toBeUndefined();
    expect(projectRootOf({ projectId: "id-shop" })).toBe("/code/shop");
    expect(projectRootOf({})).toBeNull();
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
