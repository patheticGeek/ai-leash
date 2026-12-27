import { beforeEach, expect, it, vi } from "vitest";
import { askedFor, request } from "../lib/fakeHost";

const stored = new Map<string, string>();
vi.stubGlobal("localStorage", {
  get length() {
    return stored.size;
  },
  key: (i: number) => [...stored.keys()][i] ?? null,
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => stored.set(k, v),
  removeItem: (k: string) => stored.delete(k),
});
vi.stubGlobal("window", { addEventListener: vi.fn() });
vi.mock("../lib/host", () => import("../lib/fakeHost"));

const { bootDrafts, drafts, giveBack, importOldNewThreadDraft } = await import(
  "./drafts"
);
const { LS_KEYS } = await import("../lib/localStorageKeys");

const file = (id: string) => ({
  id,
  kind: "file" as const,
  name: id,
  mime: "text/plain",
  size: 1,
});

beforeEach(() => {
  stored.clear();
  request.mockReset();
  request.mockImplementation(async (_method, params) => ({ draft: params }));
});

it("hands over what the window used to keep, once", async () => {
  stored.set(`${LS_KEYS.oldThreadDraftPrefix}old`, "Not sent yet");
  await bootDrafts();
  expect(askedFor("drafts.save")).toMatchObject([
    { threadId: "old", text: "Not sent yet" },
  ]);
  expect(drafts.read({ threadId: "old" }).text).toBe("Not sent yet");
  expect(stored.has(`${LS_KEYS.oldThreadDraftPrefix}old`)).toBe(false);
});

it("gives the next new thread the one draft there was for them", () => {
  stored.set(LS_KEYS.oldNewThreadDraft, "An idea");
  importOldNewThreadDraft({ projectId: "shop" });
  importOldNewThreadDraft({ projectId: "blog" });
  expect(drafts.read({ projectId: "shop" }).text).toBe("An idea");
  expect(drafts.read({ projectId: "blog" }).text).toBe("");
});

it("puts what couldn't be sent before what was typed since", () => {
  const of = { threadId: "a" };
  giveBack(of, { text: "Fix it", attachments: [file("f1")] });
  expect(drafts.read(of).text).toBe("Fix it");
  giveBack(of, { text: "Earlier", attachments: [file("f2")] });
  const both = {
    text: "Earlier\n\nFix it",
    attachments: [file("f2"), file("f1")],
  };
  expect(drafts.read(of)).toEqual(both);
  giveBack(of, { text: "", attachments: [] });
  expect(drafts.read(of)).toEqual(both);
});
