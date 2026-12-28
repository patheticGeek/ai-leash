import type { TerminalEntry } from "@ai-leash/core/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { askedFor, request, tellAnew } from "../lib/fakeHost";

// The store's slices read and write tab state through localStorage.
const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});

vi.mock("../lib/host", () => import("../lib/fakeHost"));
vi.mock("../data/threadStreams", () => ({
  threadStreams: { load: () => Promise.resolve() },
}));
// Its xterm needs a page.
const endTerminal = vi.fn(async (_id: string) => {});
const saveTerminalName = vi.fn();
const dropTerminal = vi.fn();
vi.mock("../lib/terminalSessions", () => ({
  dropTerminal,
  endTerminal,
  saveTerminalName,
  giveTerminalThread: vi.fn(),
}));

const { useAppStore } = await import("./index");
const { PRIMARY_THREAD_TAB } = await import("./panelSlice");
const { followTerminals } = await import("./hostTerminals");

const shell = (
  terminalId: string,
  more: Partial<TerminalEntry> = {},
): TerminalEntry => ({ terminalId, status: "running", ...more });
const tell = (...terminals: TerminalEntry[]) =>
  tellAnew("terminals", { terminals });
const tabs = () => useAppStore.getState().panelTabs;

describe("terminal tabs as the host's shells are", () => {
  let stop: () => void;
  beforeEach(() => {
    stop?.();
    request.mockClear();
    endTerminal.mockClear();
    dropTerminal.mockClear();
    saveTerminalName.mockClear();
    useAppStore.setState({
      activeThreadId: "main",
      panelTabs: [],
      activePanelTabId: null,
      threadTabs: [PRIMARY_THREAD_TAB],
      activeThreadTabId: "primary",
    });
    tell();
    stop = followTerminals();
  });

  it("opens a tab for another device's shell, and takes its name and number", () => {
    useAppStore
      .getState()
      .openTerminalTab({ id: "terminal:phone", label: "Terminal" });
    expect(useAppStore.getState().activePanelTabId).toBe("terminal:phone");
    expect(useAppStore.getState().sidePanelOpen).toBe(true);

    tell(shell("terminal:phone", { number: 2 }));
    expect(tabs()[0]).toMatchObject({ kind: "terminal", label: "Terminal 2" });

    tell(shell("terminal:phone", { number: 2, name: "logs" }));
    expect(tabs()[0].userTitle).toBe("logs");
    tell(shell("terminal:phone", { number: 2 }));
    expect(tabs()[0].userTitle).toBeUndefined();
  });

  it("closes the tab of a shell that was ended elsewhere", () => {
    useAppStore
      .getState()
      .openTerminalTab({ id: "terminal:one", label: "Terminal 1" });
    // Not started yet, so not listed: it stays.
    tell(shell("terminal:other"));
    expect(tabs()).toHaveLength(1);

    tell(shell("terminal:one"), shell("terminal:other"));
    tell(shell("terminal:other"));
    expect(tabs()).toHaveLength(0);
    expect(endTerminal).toHaveBeenCalledWith("terminal:one");
  });

  it("leaves another device's shell running when its thread is forgotten", () => {
    useAppStore
      .getState()
      .openTerminalTab({ id: "terminal:phone", label: "Terminal 1" });
    useAppStore.getState().forgetThreadPanelState("main");
    expect(dropTerminal).toHaveBeenCalledWith("terminal:phone");
    expect(endTerminal).not.toHaveBeenCalled();

    useAppStore.getState().closeTab("terminal:phone");
    expect(endTerminal).toHaveBeenCalledWith("terminal:phone");
  });

  it("gives the host a name this window had kept", () => {
    useAppStore.getState().openTerminalTab({
      id: "terminal:old",
      label: "Terminal 1",
      userTitle: "server",
    });
    tell(shell("terminal:old", { number: 1 }));
    expect(saveTerminalName).toHaveBeenCalledWith("terminal:old", "server");
    expect(tabs()[0].userTitle).toBe("server");
    expect(askedFor("terminals.set_name")).toEqual([]);
  });
});
