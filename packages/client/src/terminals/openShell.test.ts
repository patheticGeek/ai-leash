import type { TerminalInfo, TerminalState } from "@ai-leash/core/types";
import { beforeEach, expect, it, vi } from "vitest";
import { createFakeHost, type FakeHost } from "../testing";
import { openShell, type ShellScreen } from "./openShell";

const info: TerminalInfo = {
  status: "running",
  runId: "r1",
  startedAt: 1,
  cols: 80,
  rows: 24,
};
const state = (text: string, runId = "r1"): TerminalState => ({
  info: { ...info, runId },
  output: { offset: 0, data: btoa(text) },
});

let host: FakeHost;
let written: string[];
let type: (data: string) => void;
let retitle: (title: string) => void;
let parse: (() => void)[];
let term: ShellScreen;
const followers = () => host.followers("terminal", { terminalId: "t1" });
const start = vi.fn(async () => ({ isResumed: false }));
const titles: (string | undefined)[] = [];

beforeEach(() => {
  start.mockClear();
  titles.length = 0;
  written = [];
  parse = [];
  host = createFakeHost({
    "terminals.write": () => ({}),
    "terminals.resize": () => ({}),
  });
  term = {
    cols: 40,
    rows: 20,
    write: (data, onParsed) => {
      written.push(
        typeof data === "string" ? data : String.fromCharCode(...data),
      );
      if (onParsed) parse.push(onParsed);
    },
    onData: (listener) => {
      type = listener;
      return { dispose: () => {} };
    },
    onTitleChange: (listener) => {
      retitle = listener;
      return { dispose: () => {} };
    },
  };
});

const open = () =>
  openShell(host, term, "t1", {
    start,
    onTitle: (title) => titles.push(title),
    typed: (data) => data.toUpperCase(),
  });

it("starts a shell that isn't there, at the screen's size", async () => {
  open();
  followers().end({ code: "not_found", message: "That terminal is gone." });
  expect(start).toHaveBeenCalledWith({ cols: 40, rows: 20 });
  await vi.waitFor(() => expect(followers().count()).toBe(1));
  followers().start(state("$ "));
  // It's ours, so what it asks at first is answered.
  type("ls");
  await vi.waitFor(() =>
    expect(host.askedFor("terminals.write")).toEqual([
      { terminalId: "t1", text: "LS" },
    ]),
  );
});

it("says why it can't start one, and doesn't go on trying", async () => {
  start.mockRejectedValueOnce(new Error("No shell."));
  open();
  followers().end({ code: "not_found", message: "That terminal is gone." });
  await vi.waitFor(() =>
    expect(written).toEqual(["\x1b[31mNo shell.\x1b[0m\r\n"]),
  );
  expect(start).toHaveBeenCalledTimes(1);
});

it("types nothing while what was said before is taken in", async () => {
  open();
  followers().start(state("\x1b[6n"));
  type("\x1b[1;1R");
  expect(host.askedFor("terminals.write")).toEqual([]);
  for (const parsed of parse) parsed();
  type("a");
  await vi.waitFor(() =>
    expect(host.askedFor("terminals.write")).toHaveLength(1),
  );
  expect(start).not.toHaveBeenCalled();
});

it("has the shell take the screen's size", async () => {
  open();
  followers().start(state(""));
  await vi.waitFor(() =>
    expect(host.askedFor("terminals.resize")).toEqual([
      { terminalId: "t1", cols: 40, rows: 20 },
    ]),
  );
});

it("is called what the desktop would call its tab", () => {
  open();
  followers().start({
    info: { ...info, title: "vim", cwd: "~/app" },
    output: { offset: 0, data: "" },
  });
  expect(titles.at(-1)).toBe("vim");
  followers().tell({
    type: "info",
    info: { ...info, isBusy: true, program: "htop", cwd: "~/app" },
  });
  expect(titles.at(-1)).toBe("htop");
  retitle(" Processes ");
  expect(titles.at(-1)).toBe("Processes");
});

it("clears the screen for a shell started anew", () => {
  open();
  followers().start(state("one"));
  followers().start(state("two", "r2"));
  expect(written).toEqual(["one", "\x1bc", "two"]);
});
