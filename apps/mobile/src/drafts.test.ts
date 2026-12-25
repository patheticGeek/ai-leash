import { createFakeHost } from "@ai-leash/client/testing";
import { beforeEach, expect, it, vi } from "vitest";
import { createComputerDrafts, giveBack, mentionInDraft } from "./drafts";
import {
  changeNewThread,
  finishNewThread,
  nextProjectId,
  prepareNewThread,
  rememberProject,
} from "./newThreadSettings";

beforeEach(() => localStorage.clear());

const setUp = () => {
  const host = createFakeHost();
  return { host, drafts: createComputerDrafts(host.drafts, "c") };
};

it("hands over the drafts the phone kept alone", async () => {
  const draft = (text: string) => JSON.stringify({ text, attachments: [] });
  localStorage.setItem("draft c a", draft("Also check"));
  localStorage.setItem("draft c new", draft("A new page"));
  localStorage.setItem("draft c new task p", '{"title":"Later"}');
  localStorage.setItem("draft other a", draft("Not this one"));
  rememberProject("c", "p");
  const { host, drafts } = setUp();
  expect(drafts.read({ threadId: "a" }).text).toBe("Also check");
  expect(drafts.read({ projectId: "p" }).text).toBe("A new page");
  drafts.sync();
  await vi.waitFor(() =>
    expect(Object.values(host.data.drafts).map((d) => d?.text)).toEqual(
      expect.arrayContaining(["Also check", "A new page"]),
    ),
  );
  expect(localStorage.getItem("draft c a")).toBeNull();
  expect(localStorage.getItem("draft c new")).toBeNull();
  expect(localStorage.getItem("draft c new task p")).toBeTruthy();
  expect(localStorage.getItem("draft other a")).toBeTruthy();
});

it("puts things around what's written", () => {
  const box = { ...setUp(), of: { threadId: "a" } };
  mentionInDraft(box, "@a.ts");
  mentionInDraft(box, "@b.ts");
  expect(box.drafts.read(box.of).text).toBe("@a.ts @b.ts ");
  giveBack(box, { text: "Not sent", attachments: [] });
  expect(box.drafts.read(box.of).text).toBe("Not sent\n\n@a.ts @b.ts ");
});

it("keeps what's picked for a new thread for as long as its draft", () => {
  const { drafts } = setUp();
  const write = (text: string) =>
    drafts.change({ projectId: "p" }, (d) => ({ ...d, text }));
  prepareNewThread(drafts, "c", "p");
  write("Half a thought");
  prepareNewThread(drafts, "c");
  expect(nextProjectId("c")).toBe("p");

  const sent = {
    threadId: "t",
    projectId: "p",
    text: "Half a thought",
    what: "",
  };
  changeNewThread("c", { sent });
  finishNewThread(drafts, "c", "another");
  expect(drafts.read({ projectId: "p" }).text).toBe("Half a thought");
  finishNewThread(drafts, "c", "t");
  expect(drafts.read({ projectId: "p" }).text).toBe("");
  expect(nextProjectId("c")).toBeUndefined();
});
