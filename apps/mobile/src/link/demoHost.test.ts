import { createHostClient } from "@ai-leash/core/host";
import type { ThreadEvent } from "@ai-leash/core/types";
import { beforeEach, expect, it, vi } from "vitest";
import demoHost from "../../src-tauri/plugins/host-link/android/src/main/assets/demo-host.json";
import { createBrowserLink } from "./browserLink";
import { createDemoTransport } from "./demoHost";
import { DEMO_THREADS } from "./demoThreads";
import type { HostLink } from "./hostLink";

let link: HostLink;
let transport: ReturnType<typeof createDemoTransport>;

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(async () => {
  vi.useFakeTimers();
  link = createBrowserLink();
  await link.connectDemo();
  await wait(0);
  transport = createDemoTransport(link, "demo");
  return () => vi.useRealTimers();
});

it("has what its script says it has", () => {
  const [welcome] = demoHost.hello;
  expect(welcome.methods?.toSorted()).toEqual(transport.methods.toSorted());
  expect(welcome.topics?.toSorted()).toEqual(transport.topics.toSorted());
});

it("has something in each of its threads", async () => {
  const host = createHostClient(transport);
  const ids = demoHost.hello.flatMap((m) => m.threads ?? []).map((t) => t.id);
  expect(Object.keys(DEMO_THREADS)).toEqual(expect.arrayContaining(ids));
  for (const [id, { subAgents = [], sideThreads = [] }] of Object.entries(
    DEMO_THREADS,
  )) {
    const found = await host.request("threads.find", { handle: id });
    expect(found.thread ?? found.subAgent, id).toBeTruthy();
    for (const other of [...subAgents, ...sideThreads]) {
      expect(DEMO_THREADS[other.id]?.items.length, other.id).toBeGreaterThan(0);
    }
  }
  await expect(
    host.request("threads.page", { threadId: "gone", cursor: "9" }),
  ).rejects.toMatchObject({ code: "not_found" });
  await expect(
    host.request("board.update", { projectId: "demo-studio" }),
  ).rejects.toMatchObject({ code: "unknown_method" });
});

it("tells how a turn goes on and ends, once it's looked at", async () => {
  const host = createHostClient(transport);
  const events: ThreadEvent[] = [];
  const states = vi.fn();
  const params = { threadId: "demo-search" };
  const stop = host.subscribe("thread", params, {
    onState: states,
    onEvents: (more) => events.push(...more),
  });
  await wait(700);
  expect(states).toHaveBeenCalledTimes(1);
  expect(states.mock.lastCall?.[0].info.runningSince).toBeGreaterThan(0);
  expect(events).toHaveLength(1);
  await link.runDemoEvent("usage_limit", 0);
  await wait(0);
  const last = events.findLast((e) => e.type === "info");
  expect(last?.info).toMatchObject({ rateLimit: {}, lastTurn: {} });
  expect(last?.info.runningSince).toBeUndefined();

  await link.runDemoEvent("drop", 0);
  await wait(0);
  await expect(
    host.request("threads.find", { handle: "demo-search" }),
  ).rejects.toMatchObject({ code: "not_connected" });
  // The demo begins anew.
  await wait(1001);
  const { info } = states.mock.lastCall?.[0] ?? {};
  expect(info.runningSince).toBeGreaterThan(0);
  expect(info.rateLimit).toBeUndefined();
  const told = events.length;
  stop();
  await wait(2000);
  expect(events).toHaveLength(told);
});
