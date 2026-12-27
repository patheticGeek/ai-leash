import type { TopicHandlers } from "@ai-leash/core/host";
import type {
  HostTopics,
  TerminalEvent,
  TerminalInfo,
  TerminalState,
} from "@ai-leash/core/types";
import { beforeEach, expect, it, vi } from "vitest";
import {
  followTerminal,
  type TerminalHost,
  terminalInput,
} from "./followTerminal";

type Told = TopicHandlers<HostTopics["terminal"]["state"], TerminalEvent>;

const request = vi.fn();
const subscribe = vi.fn();
const server = { request, subscribe } as unknown as TerminalHost;

const info: TerminalInfo = {
  status: "running",
  runId: "r1",
  startedAt: 1,
  cols: 80,
  rows: 24,
};
const output = (offset: number, text: string) => ({
  offset,
  data: btoa(text),
});

let host: Told;
let written: string[];
beforeEach(() => {
  vi.clearAllMocks();
  written = [];
  subscribe.mockImplementation((_topic, _params, handlers: Told) => {
    host = handlers;
    return () => {};
  });
});

const follow = () =>
  followTerminal(server, "t1", {
    onStart: ({ info }) => written.push(`<${info.runId}>`),
    write: (bytes, isOld) =>
      written.push(String.fromCharCode(...bytes) + (isOld ? "*" : "")),
    onInfo: ({ status }) => written.push(status),
  });
const state = (offset: number, text: string, runId = "r1"): TerminalState => ({
  info: { ...info, runId },
  output: output(offset, text),
});
const says = (offset: number, text: string): TerminalEvent => ({
  type: "output",
  output: output(offset, text),
});

it("writes each byte once, whatever comes twice", () => {
  follow();
  host.onState(state(3, "abc"));
  host.onEvents([says(3, "abc"), says(5, "cd"), says(7, "e")]);
  // Told anew: what's new in it is.
  host.onState(state(3, "abcdef"));
  expect(written).toEqual([
    "<r1>",
    "abc*",
    "running",
    "d",
    "e",
    "f",
    "running",
  ]);
});

it("goes on after what the host no longer has", () => {
  follow();
  host.onState(state(0, "ab"));
  host.onEvents([says(9, "x"), says(10, "y")]);
  expect(written.slice(3)).toEqual(["\x18", "x", "y"]);
});

// Within the same second, too.
it("starts over with another shell", () => {
  follow();
  host.onState(state(0, "long ago"));
  host.onState(state(0, "$ ", "r2"));
  expect(written.slice(3)).toEqual(["<r2>", "$ *", "running"]);
});

it("types and sizes one after the other", async () => {
  const answers: (() => void)[] = [];
  request.mockImplementation(
    () => new Promise<void>((resolve) => answers.push(resolve)),
  );
  const input = terminalInput(server, "t1");
  input.write("a");
  input.write("b");
  input.resize(80, 24);
  input.write("c");
  input.resize(100, 30);
  expect(request).toHaveBeenCalledTimes(1);
  answers.shift()?.();
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  answers.shift()?.();
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(3));
  const terminalId = "t1";
  expect(request.mock.calls).toEqual([
    ["terminals.write", { terminalId, text: "a" }],
    ["terminals.resize", { terminalId, cols: 100, rows: 30 }],
    ["terminals.write", { terminalId, text: "bc" }],
  ]);
});

it("goes on typing after what couldn't be", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  request.mockRejectedValueOnce(new Error("It has ended."));
  request.mockResolvedValue({});
  const input = terminalInput(server, "t1");
  input.write("a");
  input.write("b");
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
});
