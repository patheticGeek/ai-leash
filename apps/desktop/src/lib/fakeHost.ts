// The host for tests, in place of `host.ts`: it has the projects and threads it
// was given (`hostHas`), tells what a test has it tell (`tell`), and notes what
// it's asked (`request`).
//
//   vi.mock("../lib/host", () => import("../lib/fakeHost"));

import type { TopicHandlers } from "@ai-leash/core/host";
import type { HostLocalTopics } from "@ai-leash/core/host-local";
import type {
  ComposerState,
  HostTopics,
  Project,
  Thread,
  ThreadList,
  ThreadsEvent,
} from "@ai-leash/core/types";
import { vi } from "vitest";

type Handlers = TopicHandlers<unknown, unknown>;
const followers = new Map<string, Handlers>();

type Topics = Omit<HostTopics, "thread" | "terminal"> & HostLocalTopics;
type States = { [Topic in keyof Topics]: Topics[Topic]["state"] };

export const messageBox = (more: Partial<ComposerState> = {}) => ({
  options: { agent: { id: "claude", name: "Claude" } },
  queue: [],
  ...more,
});

const DEVICE_PREFERENCES: States["device_preferences"] = {
  composeMode: false,
  composerMaxRows: 6,
  transcriptWidth: "md",
  collapseFinishedTurns: true,
  showNewThreadHints: true,
  debugModeEnabled: false,
  debugShowIds: false,
  uiFontFamily: "",
  uiFontSize: 14,
  codeFontFamily: "",
  codeFontSize: 12,
  sidebarTaskThreads: "all",
  sidebarLayout: "project",
  terminalScrollbackLines: 5000,
  htmlOpensAs: "preview",
  boardSort: "created-desc",
  boardToolNames: true,
  showUsageInSidebar: true,
  sidebarUsageAgents: null,
  notificationsEnabled: true,
  notifyOnComplete: true,
  notifyOnFailed: true,
  notifyOnUsageLimit: true,
  notifyOnPrompts: true,
  notificationSound: true,
  notifyAttention: true,
  browserAllowedSites: [],
  browserProgram: "",
};

const states: States = {
  projects: { projects: [] },
  terminals: { terminals: [] },
  threads: {
    threads: [],
    done: { count: 0, taskCount: 0 },
    homePath: "/home/me",
  },
  composer: messageBox(),
  prompts: { prompts: [] },
  agents: { agents: [] },
  agent_settings: { agents: [] },
  board: { tasks: [], epics: [], doneCount: 0 },
  boards: { boards: [] },
  checkout: { path: "/home/me" },
  review_comments: { comments: [] },
  actions: { actions: [] },
  background_terminals: { terminals: [] },
  sub_agents: { subAgents: [] },
  usage: { quotas: [] },
  preferences: { sideThreads: {}, projectThreads: {}, taskThreads: {} },
  draft: {},
  opened_files: {},
  device_preferences: DEVICE_PREFERENCES,
  connectivity: {
    isEnabled: false,
    isDiscoverable: false,
    sends: {},
    deviceName: "",
    defaultName: "me",
    requests: [],
    phones: [],
  },
  agent_messages: {},
};

/** Answers `{}` unless a test has it do otherwise. */
export const request = vi.fn(
  async (_method: string, _params: object): Promise<unknown> => ({}),
);

export const host = {
  request,
  subscribe(topic: keyof States, _params: object, handlers: Handlers) {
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

/** Has the host tell the last follower of a topic. */
export const tell = <Topic extends keyof Topics>(
  topic: Topic,
  ...events: Topics[Topic]["event"][]
) => followers.get(topic)?.onEvents(events);

/** Has the host tell a topic anew. */
export function tellAnew<Topic extends keyof Topics>(
  topic: Topic,
  state: States[Topic],
) {
  states[topic] = state;
  followers.get(topic)?.onState(state);
}

export const tellThreads = (...events: ThreadsEvent[]) =>
  followers.get("threads")?.onEvents(events);

export const tellProjects = (...projects: Project[]) =>
  followers.get("projects")?.onEvents([{ type: "changed", projects }]);

/** What was asked for by one method, in order. */
export const askedFor = (method: string) =>
  request.mock.calls.filter(([m]) => m === method).map(([, params]) => params);
