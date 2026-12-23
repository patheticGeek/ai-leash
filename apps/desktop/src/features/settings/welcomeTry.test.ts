// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

const pick = vi.hoisted(() => vi.fn());
vi.mock("@/app/projectActions", () => ({ pickProjectFolder: pick }));

import { useAppStore } from "@/store";
import { PROJECT_THREAD_TAB_ID } from "@/store/panelSlice";
import { tryWelcomeFeature } from "./welcomeTry";

const calls: string[] = [];
const onStart = () => calls.push("start");

beforeEach(() => {
  calls.length = 0;
  pick.mockReset();
  useAppStore.setState({
    projectRoot: null,
    activeThreadId: null,
    composerPrefill: null,
    startNewProjectlessThread: async () => void calls.push("projectless"),
    startNewThread: async (root) => void calls.push(`new ${root}`),
    addProject: async (root) => void calls.push(`add ${root}`),
    openProjectBoard: async (root) => {
      calls.push(`board ${root}`);
      useAppStore.setState({ activeThreadId: "project-thread" });
    },
    activateTab: (id) => void calls.push(`tab ${id}`),
  });
});

const prefill = () => useAppStore.getState().composerPrefill;

describe("tryWelcomeFeature", () => {
  it("asks for a mockup without a project", async () => {
    await tryWelcomeFeature("mockup", onStart);
    expect(calls).toEqual(["start", "projectless"]);
    expect(prefill()?.threadId).toBeNull();
    expect(prefill()?.text).toMatch(/mockups/);
    expect(pick).not.toHaveBeenCalled();
  });

  it("changes nothing when no folder is picked", async () => {
    pick.mockResolvedValue(null);
    await tryWelcomeFeature("plan", onStart);
    expect(calls).toEqual([]);
    expect(prefill()).toBeNull();
  });

  it("plans in the project thread of the folder picked", async () => {
    pick.mockResolvedValue("/p");
    await tryWelcomeFeature("plan", onStart);
    expect(calls).toEqual([
      "start",
      "add /p",
      "board /p",
      `tab ${PROJECT_THREAD_TAB_ID}`,
    ]);
    expect(prefill()?.threadId).toBe("project-thread");
  });

  it("finds commands in the project already open", async () => {
    useAppStore.setState({ projectRoot: "/open" });
    await tryWelcomeFeature("actions", onStart);
    expect(calls).toEqual(["start", "new /open"]);
    expect(pick).not.toHaveBeenCalled();
    expect(prefill()?.text).toMatch(/ai-leash actions/);
  });
});
