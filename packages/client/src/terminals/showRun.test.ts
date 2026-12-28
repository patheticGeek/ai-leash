import type { TopicHandlers } from "@ai-leash/core/host";
import type {
  HostTopics,
  TerminalEvent,
  TerminalState,
} from "@ai-leash/core/types";
import { Terminal } from "@xterm/xterm";
import { expect, it, vi } from "vitest";
import type { TerminalHost } from "./followTerminal";
import { showRun } from "./showRun";

type Told = TopicHandlers<HostTopics["terminal"]["state"], TerminalEvent>;

const request = vi.fn(async () => ({}));
const subscribe = vi.fn();
const server = { request, subscribe } as unknown as TerminalHost;

// It asks where the cursor is.
const output = (offset: number) => ({ offset, data: btoa("\x1b[6n") });
const STATE: TerminalState = {
  info: {
    status: "running",
    runId: "r1",
    startedAt: 1,
    cols: 80,
    rows: 24,
  },
  output: output(0),
};

it("answers what a process asks now, not what it asked before", async () => {
  let host = {} as Told;
  subscribe.mockImplementation((_topic, _params, handlers: Told) => {
    host = handlers;
    return () => {};
  });
  const term = new Terminal();
  const parsed = () => new Promise<void>((resolve) => term.write("", resolve));
  const { stop } = showRun(server, term, "t1");
  host.onState(STATE);
  await parsed();
  expect(request).not.toHaveBeenCalled();

  host.onEvents([{ type: "output", output: output(4) }]);
  await parsed();
  const answer = { terminalId: "t1", text: "\x1b[1;1R" };
  expect(request.mock.calls).toEqual([["terminals.write", answer]]);

  // Told anew, with more than it had said by then.
  request.mockClear();
  host.onState({ ...STATE, output: output(8) });
  await parsed();
  expect(request).toHaveBeenCalledTimes(1);
  stop();
});

it("only shows one that's to be looked at", async () => {
  let host = {} as Told;
  subscribe.mockImplementation((_topic, _params, handlers: Told) => {
    host = handlers;
    return () => {};
  });
  request.mockClear();
  const term = new Terminal();
  const parsed = () => new Promise<void>((resolve) => term.write("", resolve));
  const run = showRun(server, term, "t1", { isReadOnly: true });
  host.onState(STATE);
  host.onEvents([{ type: "output", output: output(4) }]);
  await parsed();
  term.resize(40, 10);
  run.tellSize();
  expect(request).not.toHaveBeenCalled();
  run.stop();
});
