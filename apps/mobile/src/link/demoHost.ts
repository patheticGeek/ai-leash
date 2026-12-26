// The host API of the demo's computer, in the page: on the phone and in a
// browser alike. Neither the plugin's `DemoTransport` nor `browserLink` have
// any of it: they play the script, whose `welcome` (`demo-host.json`) says what
// there is here.

import type { CallError, Transport } from "@ai-leash/core/host";
import type {
  HostError,
  HostMethods,
  HostTopics,
  ThreadsEvent,
} from "@ai-leash/core/types";
import { createDemoDesk, type DemoDesk } from "./demoDesk";
import type { HostLink } from "./hostLink";

/** Fewer than a computer sends, so that the demo has a second page too. */
const PAGE = 8;

type Method = keyof HostMethods;
type Topic = keyof HostTopics;

export type DemoMethods = {
  [M in Method]?: (
    params: HostMethods[M]["params"],
  ) => HostMethods[M]["result"];
};

/** How it is now, and what to tell of a change: none for one whose events are
 * told as they happen. */
export type DemoTopics = {
  [T in Topic]?: {
    state: (params: HostTopics[T]["params"]) => HostTopics[T]["state"];
    changes?: (
      now: HostTopics[T]["state"],
      before: HostTopics[T]["state"],
    ) => HostTopics[T]["event"][];
  };
};

export const notFound = (message: string): HostError => ({
  code: "not_found",
  message,
});

/** The last page of `all`, or the one before `cursor`, from where a turn
 * begins. */
function pageOf(desk: DemoDesk, threadId: string, cursor?: string) {
  const state = desk.transcriptOf(threadId);
  if (!state) throw notFound("This thread isn't in the demo.");
  const end = cursor === undefined ? Infinity : Number(cursor);
  const items = state.items.filter(({ id }) => id.messageId < end);
  let first = Math.max(0, items.length - PAGE);
  while (first > 0 && items[first].type !== "user") first--;
  const page = { items: items.slice(first) };
  if (first === 0) return page;
  return { ...page, nextCursor: String(items[first].id.messageId) };
}

function reading(desk: DemoDesk): { methods: DemoMethods; topics: DemoTopics } {
  return {
    methods: {
      "threads.page": ({ threadId, cursor }) => pageOf(desk, threadId, cursor),
      "threads.find": ({ handle }) => ({
        thread: desk.threadOf(handle),
        subAgent: desk.subAgentOf(handle),
      }),
    },
    topics: {
      projects: {
        state: () => ({
          projects: (desk.computer()?.projects ?? []).map((project) => ({
            ...project,
            rootPath: `/home/demo/code/${project.name}`,
          })),
        }),
        changes: ({ projects }) => [{ type: "changed", projects }],
      },
      threads: {
        state: () => ({
          threads: desk.threads(),
          done: { count: 0, taskCount: 0 },
          homePath: "/home/demo",
        }),
        changes: (now, before) => {
          const known = new Map(
            before.threads.map((t) => [t.id, JSON.stringify(t)]),
          );
          const changed = now.threads.filter(
            (t) => known.get(t.id) !== JSON.stringify(t),
          );
          const there = new Set(now.threads.map((t) => t.id));
          return [
            ...changed.map(
              (thread): ThreadsEvent => ({ type: "changed", thread }),
            ),
            ...before.threads
              .filter((t) => !there.has(t.id))
              .map((t): ThreadsEvent => ({ type: "removed", threadId: t.id })),
          ];
        },
      },
      sub_agents: {
        state: ({ threadId }) => ({ subAgents: desk.subAgentsOf(threadId) }),
        changes: ({ subAgents }) => [{ type: "changed", subAgents }],
      },
      thread: {
        state: ({ threadId }) => ({
          ...pageOf(desk, threadId),
          info: desk.transcriptOf(threadId)?.info ?? {},
        }),
      },
    },
  };
}

interface Follower {
  topic: Topic;
  params: object;
  handlers: Parameters<Transport["subscribe"]>[2];
  /** Undefined until it's told. */
  told: unknown;
  /** Of a thread's: its agent goes on while one looks. */
  rest?: () => void;
}

/** Made once, for as long as the page is there. */
export function createDemoTransport(
  link: HostLink,
  computerId: string,
): Transport & { methods: string[]; topics: string[] } {
  const computer = () =>
    link.getState()?.computers.find((c) => c.id === computerId);
  const followers = new Set<Follower>();
  const desk = createDemoDesk(computer, (threadId, events) => {
    for (const f of [...followers]) {
      if (f.topic !== "thread" || !f.told) continue;
      if ((f.params as { threadId: string }).threadId !== threadId) continue;
      if (events) f.handlers.onEvents(events);
      else begin(f);
    }
  });
  const { methods, topics } = reading(desk);
  let isConnected = false;

  // By name they can't be typed.
  const stateOf = ({ topic, params }: Follower) =>
    (topics[topic] as { state: (params: object) => unknown }).state(params);

  function begin(f: Follower) {
    f.rest?.();
    try {
      f.told = stateOf(f);
      f.handlers.onState(structuredClone(f.told));
      if (f.topic !== "thread") return;
      f.rest = desk.watch((f.params as { threadId: string }).threadId);
    } catch (error) {
      followers.delete(f);
      f.handlers.onError(error);
    }
  }

  function refresh() {
    for (const f of [...followers]) {
      const { changes } = topics[f.topic] as {
        changes?: (now: unknown, before: unknown) => unknown[];
      };
      if (!changes) continue;
      const now = stateOf(f);
      if (JSON.stringify(now) === JSON.stringify(f.told)) continue;
      const events = changes(now, f.told);
      f.told = now;
      f.handlers.onEvents(structuredClone(events));
    }
  }

  function sync() {
    const wasConnected = isConnected;
    isConnected = computer()?.phase === "connected";
    if (!computer()) desk.forget();
    if (!isConnected) {
      for (const f of followers) {
        f.rest?.();
        f.told = null;
      }
      return;
    }
    desk.sync();
    if (wasConnected) refresh();
    else for (const f of [...followers]) begin(f);
  }

  link.subscribe(sync);
  sync();

  return {
    methods: Object.keys(methods),
    topics: Object.keys(topics),

    async request(method, params) {
      const name = computer()?.name ?? "the demo";
      if (!isConnected) {
        const message = `Not connected to ${name}.`;
        throw { code: "not_connected", message } satisfies CallError;
      }
      const run = methods[method as Method] as
        | ((params: object) => unknown)
        | undefined;
      if (!run) {
        const message = "The demo can't do that.";
        throw { code: "unknown_method", message } satisfies CallError;
      }
      const result = structuredClone(run(params));
      refresh();
      return result;
    },

    subscribe(topic, params, handlers) {
      const f: Follower = {
        topic: topic as Topic,
        params,
        handlers,
        told: null,
      };
      followers.add(f);
      // Later, as a computer's would come.
      queueMicrotask(() => {
        if (!followers.has(f) || f.told) return;
        if (!topics[f.topic]) {
          followers.delete(f);
          const message = "The demo doesn't have that.";
          handlers.onError({ code: "unknown_topic", message });
        } else if (isConnected) begin(f);
      });
      return () => {
        f.rest?.();
        followers.delete(f);
      };
    },
  };
}
