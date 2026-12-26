// The host for tests, in place of `host.ts`: it has the projects and threads it
// was given (`hostHas`), and notes what it's asked (`request`).
//
//   vi.mock("../lib/host", () => import("../lib/fakeHost"));

import type { TopicHandlers } from "@ai-leash/core/host";
import type {
  Project,
  Thread,
  ThreadList,
  ThreadsEvent,
} from "@ai-leash/core/types";
import { vi } from "vitest";

type Handlers = TopicHandlers<unknown, unknown>;
const followers = new Map<string, Handlers>();

const states: { projects: { projects: Project[] }; threads: ThreadList } = {
  projects: { projects: [] },
  threads: {
    threads: [],
    done: { count: 0, taskCount: 0 },
    homePath: "/home/me",
  },
};

/** Answers `{}` unless a test has it do otherwise. */
export const request = vi.fn(
  async (_method: string, _params: object): Promise<unknown> => ({}),
);

export const host = {
  request,
  subscribe(topic: keyof typeof states, _params: object, handlers: Handlers) {
    followers.set(topic, handlers);
    handlers.onState(states[topic]);
    return () => followers.delete(topic);
  },
};

export const projectRow = (name: string): Project => ({
  id: `id-${name}`,
  rootPath: `/code/${name}`,
  name,
  lastOpenedAt: 1,
});

export const threadRow = (id: string, more: Partial<Thread> = {}): Thread => ({
  id,
  state: "idle",
  updatedAt: 1,
  ...more,
});

/** Has the host tell both lists anew. */
export function hostHas(projects: Project[], threads: Partial<ThreadList>) {
  states.projects = { projects };
  states.threads = {
    threads: [],
    done: { count: 0, taskCount: 0 },
    homePath: "/home/me",
    ...threads,
  };
  followers.get("projects")?.onState(states.projects);
  followers.get("threads")?.onState(states.threads);
}

export const tellThreads = (...events: ThreadsEvent[]) =>
  followers.get("threads")?.onEvents(events);

export const tellProjects = (...projects: Project[]) =>
  followers.get("projects")?.onEvents([{ type: "changed", projects }]);

/** What was asked for by one method, in order. */
export const askedFor = (method: string) =>
  request.mock.calls.filter(([m]) => m === method).map(([, params]) => params);
