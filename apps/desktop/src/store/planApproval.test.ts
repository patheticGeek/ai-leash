import { beforeEach, describe, expect, it, vi } from "vitest";

// The store's slices read and write tab state through localStorage.
const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});

const respondPermission = vi.fn(
  (_id: string, _approved: boolean, _feedback?: string) => Promise.resolve(),
);
vi.mock("../lib/tauriApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/tauriApi")>();
  return { ...actual, api: { ...actual.api, respondPermission } };
});

import type { PermissionRequestPayload } from "../lib/tauriApi";

const { useAppStore, planRequestFor, promptPermissionsForSession } =
  await import("./index");

const plan = (sessionId: string, id = `${sessionId}-plan`) =>
  ({
    id,
    sessionId,
    parentSessionId: null,
    kind: "plan",
    title: "Approve this plan?",
    detail: "# Plan",
  }) satisfies PermissionRequestPayload;

describe("plan approvals", () => {
  beforeEach(() => {
    respondPermission.mockClear();
    useAppStore.setState({
      activeSessionId: "on-screen",
      pendingPermissions: {},
      panelTabs: [],
      activePanelTabId: null,
      chatTabs: [{ id: "primary", kind: "primary", label: "Agent" }],
      activeChatTabId: "primary",
      panelStateByConversation: {},
      chatStateByConversation: {},
      sidePanelOpen: false,
    });
  });

  it("open the Plan tab of the chat on screen, opening its side panel", () => {
    useAppStore.getState().addPendingPermission(plan("on-screen"));
    const s = useAppStore.getState();
    expect(s.panelTabs.map((t) => t.kind)).toEqual(["plan"]);
    expect(s.activePanelTabId).toBe("plan");
    expect(s.sidePanelOpen).toBe(true);
    // Answered from there, not the composer's prompt.
    expect(planRequestFor(s, "on-screen")?.id).toBe("on-screen-plan");
    expect(promptPermissionsForSession(s, "on-screen")).toEqual([]);
  });

  it("go into another chat's saved tabs, each chat its own", () => {
    useAppStore.getState().addPendingPermission(plan("other"));
    const s = useAppStore.getState();
    expect(s.panelTabs).toEqual([]);
    expect(s.panelStateByConversation.other).toMatchObject({
      panelTabs: [{ id: "plan", kind: "plan", label: "Plan" }],
      activePanelTabId: "plan",
      sidePanelOpen: true,
    });
    expect(planRequestFor(s, "other")?.id).toBe("other-plan");
    expect(planRequestFor(s, "on-screen")).toBeNull();
  });

  it("from a sub-agent or a side chat stay in the composer's prompt", () => {
    const { addPendingPermission } = useAppStore.getState();
    addPendingPermission({ ...plan("sub"), parentSessionId: "on-screen" });
    useAppStore.setState({
      panelTabs: [
        {
          id: "sidechat:x",
          kind: "sidechat",
          sessionId: "on-screen",
          sideSessionId: "side",
          label: "Side chat",
        },
      ],
    });
    addPendingPermission(plan("side"));
    const s = useAppStore.getState();
    expect(planRequestFor(s, "sub")).toBeNull();
    expect(planRequestFor(s, "side")).toBeNull();
    expect(promptPermissionsForSession(s, "on-screen")).toHaveLength(1);
    expect(s.panelTabs.some((t) => t.kind === "plan")).toBe(false);
  });

  it("resolve the pending request at once, with the feedback", async () => {
    const { addPendingPermission, answerPermission } = useAppStore.getState();
    addPendingPermission(plan("on-screen"));
    await answerPermission("on-screen-plan", false, "Split it in two");
    expect(useAppStore.getState().pendingPermissions).toEqual({});
    expect(respondPermission).toHaveBeenCalledWith(
      "on-screen-plan",
      false,
      "Split it in two",
    );
  });
});
