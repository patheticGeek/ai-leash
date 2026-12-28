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
const state = (
  text: string,
  runId = "r1",
  more: Partial<TerminalInfo> = {},
): TerminalState => ({
  info: { ...info, runId, ...more },
  output: { offset: 0, data: btoa(text) },
});

let host: FakeHost;
let written: string[];
let sized: string[];
let type: (data: string) => void;
let parse: (() => void)[];
let queries: Map<string, () => boolean>;
let colours: (data: string) => boolean;
let term: ShellScreen & { cols: number; rows: number };
let room: { cols: number; rows: number } | undefined;
const followers = () => host.followers("terminal", { terminalId: "t1" });
const start = vi.fn(async () => ({ isResumed: false }));
const titles: (string | undefined)[] = [];

beforeEach(() => {
  start.mockClear();
  titles.length = 0;
  written = [];
  sized = [];
  parse = [];
  queries = new Map();
  room = { cols: 40, rows: 20 };
  host = createFakeHost({
    "terminals.write": () => ({}),
    "terminals.resize": () => ({}),
  });
  const disposable = { dispose: () => {} };
  term = {
    cols: 80,
    rows: 24,
    // Parsed at once, unless it's something said before (`parse`).
    write: (data, onParsed) => {
      const text =
        typeof data === "string" ? data : String.fromCharCode(...data);
      if (text) written.push(text);
      if (!onParsed) return;
      if (text) parse.push(onParsed);
      else onParsed();
    },
    resize: (cols, rows) => {
      Object.assign(term, { cols, rows });
      sized.push(`${cols}x${rows}`);
    },
    onData: (listener) => {
      type = listener;
      return disposable;
    },
    parser: {
      registerCsiHandler: ({ prefix = "", final }, handle) => {
        queries.set(prefix + final, handle);
        return disposable;
      },
      registerDcsHandler: () => disposable,
      registerOscHandler: (_, handle) => {
        colours = handle;
        return disposable;
      },
    },
  };
});

const open = () =>
  openShell(host, term, "t1", {
    viewer: "me",
    measure: () => room,
    start,
    onTitle: (title) => titles.push(title),
    typed: (data) => data.toUpperCase(),
  });
const resizes = () => host.askedFor("terminals.resize");
const writes = () => host.askedFor("terminals.write");
const mine = { terminalId: "t1", cols: 40, rows: 20, viewer: "me" };

it("starts a shell that isn't there, at the size it has room for", async () => {
  open();
  followers().end({ code: "not_found", message: "That terminal is gone." });
  expect(start).toHaveBeenCalledWith({ cols: 40, rows: 20 });
  await vi.waitFor(() => expect(followers().count()).toBe(1));
  followers().start(state("$ ", "r1", { cols: 40, rows: 20, sizedBy: "me" }));
  // It's ours, so what it asks at first is answered.
  type("ls");
  await vi.waitFor(() =>
    expect(writes()).toEqual([{ terminalId: "t1", text: "LS" }]),
  );
  expect(resizes()).toEqual([]);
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
  expect(writes()).toEqual([]);
  for (const parsed of parse) parsed();
  type("a");
  await vi.waitFor(() => expect(writes()).toHaveLength(1));
  expect(start).not.toHaveBeenCalled();
});

it("shows what a shell shows at its size, then takes its own", async () => {
  open();
  followers().start({
    info: { ...info, cols: 100, rows: 30, sizedBy: "desk" },
    screen: "$ ",
    output: { offset: 7, data: "" },
  });
  expect(written).toEqual(["$ "]);
  expect(sized).toEqual(["100x30", "40x20"]);
  await vi.waitFor(() => expect(resizes()).toEqual([mine]));
});

it("shows it at another's size until something is typed here", async () => {
  const opened = open();
  followers().start(state("", "r1", { sizedBy: "me", ...room }));
  followers().tell({
    type: "info",
    info: { ...info, cols: 120, rows: 40, sizedBy: "desk" },
  });
  expect([term.cols, term.rows]).toEqual([120, 40]);
  // The other one answers what a program asks now.
  expect(queries.get("n")?.()).toBe(true);
  expect(colours("?")).toBe(true);
  // A colour that's set is no question.
  expect(colours("#000000")).toBe(false);
  // The room here changing doesn't take the size.
  opened.refit();
  expect(resizes()).toEqual([]);
  type("a");
  await vi.waitFor(() => expect(writes()).toHaveLength(1));
  expect(resizes()).toEqual([mine]);
  expect([term.cols, term.rows]).toEqual([40, 20]);
  expect(queries.get("n")?.()).toBe(false);
  // Its own, so another room is told of.
  room = { cols: 50, rows: 20 };
  opened.refit();
  await vi.waitFor(() =>
    expect(resizes().at(-1)).toEqual({ ...mine, cols: 50 }),
  );
});

it("takes its own size once there is room to measure", async () => {
  room = undefined;
  const opened = open();
  followers().start(state("", "r1", { sizedBy: "desk" }));
  expect(resizes()).toEqual([]);
  room = { cols: 40, rows: 20 };
  opened.refit();
  await vi.waitFor(() => expect(resizes()).toEqual([mine]));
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
  followers().tell({
    type: "info",
    info: { ...info, isBusy: true, program: "htop", osc: "Processes" },
  });
  expect(titles.at(-1)).toBe("Processes");
});

it("clears the screen for a shell started anew", () => {
  open();
  followers().start(state("one"));
  followers().start(state("two", "r2"));
  expect(written).toEqual(["one", "\x1bc", "two"]);
});
