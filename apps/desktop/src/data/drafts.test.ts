import { beforeEach, expect, it, vi } from "vitest";
import { LS_KEYS } from "../lib/localStorageKeys";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
  key: (i: number) => [...storage.keys()][i] ?? null,
  get length() {
    return storage.size;
  },
});
const onClose = vi.fn();
vi.stubGlobal("window", { addEventListener: onClose });

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

const { bootDrafts, drafts, importOldNewThreadDraft } = await import(
  "./drafts"
);

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (_, { text, updatedAt }) => ({
    text,
    attachments: [],
    updatedAt,
  }));
});

it("moves the window's own drafts to the backend once", async () => {
  storage.set(`${LS_KEYS.oldThreadDraftPrefix}a`, "Also check");
  storage.set(LS_KEYS.oldNewThreadDraft, "A new page");
  bootDrafts();
  expect(drafts.read({ threadId: "a" }).text).toBe("Also check");
  // As old as can be: whatever was written since wins.
  const args = { threadId: "a", text: "Also check", attachments: [] };
  expect(invoke.mock.calls).toEqual([["set_draft", { ...args, updatedAt: 1 }]]);
  expect(onClose).toHaveBeenCalledWith("pagehide", drafts.flush);

  importOldNewThreadDraft("p");
  expect(drafts.read({ projectId: "p" }).text).toBe("A new page");
  importOldNewThreadDraft("q");
  expect(drafts.read({ projectId: "q" }).text).toBe("");
  const old = [...storage.keys()].filter(
    (key) => !key.startsWith(LS_KEYS.draftPrefix),
  );
  expect(old).toEqual([]);
});
