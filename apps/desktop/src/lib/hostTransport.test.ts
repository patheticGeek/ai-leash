import type { FromHost } from "@ai-leash/core/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let deliver: (message: FromHost) => void;
let answer: (command: string) => Promise<unknown>;
const invoke = vi.fn((command: string, _args: Record<string, unknown>) =>
  answer(command),
);
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class {
    constructor(onmessage: typeof deliver) {
      deliver = onmessage;
    }
  },
}));

const { createWindowTransport } = await import("./hostTransport");

const heard: unknown[] = [];
const handlers = {
  onState: (state: unknown) => heard.push({ state }),
  onEvents: (events: unknown[]) => heard.push({ events }),
  onError: (error: unknown) => heard.push({ error }),
};

// The id the last thing asked for went under.
function lastId(): string {
  const { subscribe, request } = invoke.mock.lastCall?.[1] ?? {};
  return ((subscribe ?? request) as { id: string }).id;
}

describe("createWindowTransport", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    heard.length = 0;
    invoke.mockClear();
    answer = () => Promise.resolve(null);
  });
  afterEach(() => vi.useRealTimers());

  it("gives each its own messages, over one channel", async () => {
    const transport = createWindowTransport();
    transport.subscribe("projects", {}, handlers);
    const id = lastId();
    const result = transport.request("projects.list", {});
    const [first, second] = invoke.mock.calls.map(([, args]) => args);
    expect(first.page).toBe(second.page);
    expect(first.channel).toBe(second.channel);

    deliver({ type: "event", id, state: { projects: [] } });
    deliver({ type: "event", id: "another", events: [0] });
    deliver({ type: "event", id, events: [1, 2] });
    deliver({ type: "response", id: lastId(), result: "done" });
    expect(heard).toEqual([{ state: { projects: [] } }, { events: [1, 2] }]);
    expect(await result).toBe("done");
  });

  it("rejects with what the host says, or why it couldn't ask", async () => {
    const transport = createWindowTransport();
    const refused = transport.request("projects.open", {});
    const error = { code: "not_found" as const, message: "Gone." };
    deliver({ type: "response", id: lastId(), error });
    await expect(refused).rejects.toBe(error);

    answer = () => Promise.reject("no such command");
    const lost = transport.request("projects.open", {});
    await expect(lost).rejects.toBe("no such command");
  });

  it("says once per frame how much it took", () => {
    createWindowTransport().subscribe("projects", {}, handlers);
    const id = lastId();
    invoke.mockClear();
    const take = (count: number) => {
      for (let i = 0; i < count; i++)
        deliver({ type: "event", id, events: [] });
    };
    take(3);
    expect(invoke).not.toHaveBeenCalled();
    vi.runAllTimers();
    take(2);
    vi.runAllTimers();
    vi.runAllTimers();
    const acked = invoke.mock.calls.map(([name, args]) => [name, args.taken]);
    expect(acked).toEqual([
      ["host_ack", 3],
      ["host_ack", 5],
    ]);
  });

  it("says why a topic ended, once", () => {
    createWindowTransport().subscribe("projects", {}, handlers);
    const id = lastId();
    const error = { code: "internal" as const, message: "Oops." };
    deliver({ type: "event", id, error });
    deliver({ type: "event", id, error });
    expect(heard).toEqual([{ error }]);
  });

  it("ends what's no longer followed, after it was asked for", async () => {
    let asked: (value: unknown) => void = () => {};
    answer = () =>
      new Promise((resolve) => {
        asked = resolve;
      });
    const stop = createWindowTransport().subscribe("projects", {}, handlers);
    const id = lastId();
    stop();
    deliver({ type: "event", id, events: [1] });
    expect(heard).toEqual([]);
    expect(invoke).toHaveBeenCalledTimes(1);
    asked(null);
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenLastCalledWith(
        "host_unsubscribe",
        expect.objectContaining({ id }),
      ),
    );
  });
});
