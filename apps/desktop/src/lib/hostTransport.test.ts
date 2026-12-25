import type { FromHost } from "@ai-leash/core/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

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

// The id the last subscription went under.
function lastId(): string {
  const { subscribe } = invoke.mock.lastCall?.[1] ?? {};
  return (subscribe as { id: string }).id;
}

describe("createWindowTransport", () => {
  beforeEach(() => {
    heard.length = 0;
    invoke.mockClear();
    answer = () => Promise.resolve({});
  });

  it("gives each follower its own messages, over one channel", () => {
    const transport = createWindowTransport();
    transport.subscribe("projects", {}, handlers);
    const id = lastId();
    transport.subscribe("projects", {}, { ...handlers, onState: () => {} });
    const [first, second] = invoke.mock.calls.map(([, args]) => args);
    expect(first.page).toBe(second.page);
    expect(first.channel).toBe(second.channel);

    deliver({ type: "event", id, state: { projects: [] } });
    deliver({ type: "event", id: lastId(), state: { projects: [] } });
    deliver({ type: "event", id, events: [1, 2] });
    expect(heard).toEqual([{ state: { projects: [] } }, { events: [1, 2] }]);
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
    let asked = () => {};
    answer = () =>
      new Promise<void>((resolve) => {
        asked = resolve;
      });
    const stop = createWindowTransport().subscribe("projects", {}, handlers);
    const id = lastId();
    stop();
    deliver({ type: "event", id, events: [1] });
    expect(heard).toEqual([]);
    expect(invoke).toHaveBeenCalledTimes(1);
    asked();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(invoke).toHaveBeenLastCalledWith(
      "host_unsubscribe",
      expect.objectContaining({ id }),
    );
  });
});
