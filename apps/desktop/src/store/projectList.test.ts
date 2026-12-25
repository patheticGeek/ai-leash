import { expect, it, vi } from "vitest";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});
const invoke = vi.fn(async (_command: string): Promise<unknown> => null);
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

const { LS_KEYS } = await import("../lib/localStorageKeys");
const { useAppStore } = await import("./index");

const row = (rootPath: string, listPosition: number | null) => ({
  rootPath,
  name: rootPath.slice(1),
  listPosition,
});
const listed = () => useAppStore.getState().recentProjects;

it("hands the window's own list to the database once, and shows the database's", async () => {
  storage.set(
    LS_KEYS.oldRecentProjects,
    JSON.stringify([{ path: "/b", name: "b" }]),
  );
  // One that can't be reached keeps it for the next time.
  invoke.mockImplementation(async (command) => {
    if (command === "add_projects") throw "locked";
    return [];
  });
  const onError = vi.spyOn(console, "error").mockImplementation(() => {});
  await useAppStore.getState().loadProjects();
  expect(onError).toHaveBeenCalledWith("locked");
  expect(storage.has(LS_KEYS.oldRecentProjects)).toBe(true);

  invoke.mockReset();
  invoke.mockImplementation(async (command) =>
    command === "list_projects"
      ? [row("/a", 1), row("/unlisted", null), row("/b", 0)]
      : null,
  );
  await useAppStore.getState().loadProjects();
  expect(invoke.mock.calls).toEqual([
    ["add_projects", { roots: ["/b"] }],
    ["list_projects"],
  ]);
  expect(storage.has(LS_KEYS.oldRecentProjects)).toBe(false);
  expect(listed()).toEqual([
    { path: "/b", name: "b" },
    { path: "/a", name: "a" },
  ]);

  invoke.mockClear();
  await useAppStore.getState().loadProjects();
  expect(invoke.mock.calls).toEqual([["list_projects"]]);
});

it("lists a project once", () => {
  invoke.mockClear();
  useAppStore.getState().listProject("/a");
  expect(invoke).not.toHaveBeenCalled();
  useAppStore.getState().listProject("/c");
  expect(invoke).toHaveBeenCalledWith("add_projects", { roots: ["/c"] });
  expect(listed().map((p) => p.path)).toEqual(["/b", "/a", "/c"]);
});

it("forgets a project that a phone removed", () => {
  invoke.mockClear();
  useAppStore.setState({ projectRoot: "/a", activeThreadId: "t1" });
  useAppStore.getState().forgetRemovedProject("/a");
  expect(listed().map((p) => p.path)).toEqual(["/b", "/c"]);
  const { projectRoot, activeThreadId } = useAppStore.getState();
  expect([projectRoot, activeThreadId]).toEqual([null, null]);
  // The computer has done it already.
  expect(invoke).not.toHaveBeenCalledWith("remove_project", expect.anything());
});
