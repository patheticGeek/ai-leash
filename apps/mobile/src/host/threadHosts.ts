import {
  createThreadStreams,
  type ThreadStreams,
} from "@ai-leash/client/threads";
import type { HostApi, HostSubscription } from "@ai-leash/core/host";
import {
  type AgentModels,
  type ComposeOptions,
  type ComposePick,
  type NewThreadProject,
  type RemoteMethods,
  type RemoteTaskThread,
  type RemoteThread,
  readTask,
  readTaskAgent,
  writeTaskAgent,
} from "@ai-leash/core/remote";
import type { Task, TaskAgentSettings, TaskSize } from "@ai-leash/core/types";
import { codeOf } from "../errors";
import { createHostClient } from "../link/hostClient";
import type { HostLink } from "../link/hostLink";
import { createRemoteHost, projectParams } from "./remoteHost";
import { createClientTransport } from "./remoteTransport";

export type RelatedThreads = RemoteMethods["threads.related"]["result"];

/** Who answers a thread. The phone's own way: the desktop's pickers hold what's
 * picked in its window, the phone asks the computer for it. */
export interface MessagePicks {
  /** `isWriting`: a message was begun, so its agent is started. */
  load: (threadId: string, isWriting: boolean) => Promise<ComposeOptions>;
  /** Says when `load` may have something else to say. */
  subscribe: (threadId: string, onChange: () => void) => HostSubscription;
  loadModels: (threadId: string) => Promise<AgentModels[]>;
  pick: (threadId: string, pick: ComposePick) => Promise<ComposeOptions>;
}

/** The same for a thread that isn't there yet: what's picked stays on the phone
 * until it's started. */
export interface NewThreadPicks {
  loadProjects: () => Promise<NewThreadProject[]>;
  load: (
    projectId: string | null,
    picks: ComposePick,
  ) => Promise<ComposeOptions>;
  loadModels: () => Promise<AgentModels[]>;
}

/** More of a task than its board has, for its own screen. */
export interface TaskDetails {
  task: Task;
  /** What its thread runs with. Null: it has none (any more). */
  thread: RemoteTaskThread | null;
}

/** The phone's own way with tasks, as with a message's picks: the desktop knows
 * its agents and folders itself. */
export interface TaskReads {
  /** Null once it's gone. */
  load: (projectId: string, taskId: string) => Promise<TaskDetails | null>;
  /** Who would work on a task with this set for it. */
  loadOptions: (
    agent: TaskAgentSettings,
    size: TaskSize | null,
  ) => Promise<ComposeOptions>;
}

/** One computer's threads, for the screens. */
export interface ThreadHost {
  api: HostApi;
  picks: MessagePicks;
  newThreadPicks: NewThreadPicks;
  tasks: TaskReads;
  /** The transcripts that are open. */
  streams: ThreadStreams;
  /** The threads that belong to one. */
  loadRelated: (threadId: string) => Promise<RelatedThreads>;
  /** One the list has, or that's done, or a project's own; null for any
   * other. */
  loadThread: (threadId: string) => Promise<RemoteThread | null>;
  /** A page of the done ones. */
  loadDone: (
    params: RemoteMethods["threads.done"]["params"],
  ) => Promise<RemoteMethods["threads.done"]["result"]>;
}

const nullIfGone = (e: unknown) => {
  if (codeOf(e) === "not_found") return null;
  throw e;
};

/** Each computer's, by its id. Made once for the page: it follows what's open
 * for as long as that's looked at. */
export function createThreadHosts(link: HostLink) {
  const client = createHostClient(link);
  const hosts = new Map<string, ThreadHost>();

  function create(computerId: string): ThreadHost {
    const transport = createClientTransport(client, computerId);
    const find = () =>
      link.getState()?.computers.find((c) => c.id === computerId);
    const getLists = () => find() ?? { threads: [], projects: [] };
    const api = createRemoteHost(transport, getLists);
    return {
      api,
      picks: {
        load: (threadId, isWriting) =>
          transport.request("compose.options", {
            threadId,
            ...(isWriting ? { isWriting } : {}),
          }),
        subscribe: (threadId, onChange) =>
          transport.subscribe(
            `compose:${threadId}`,
            (event) => {
              if (event.type === "options_changed") onChange();
            },
            onChange,
          ),
        loadModels: async (threadId) =>
          (await transport.request("compose.models", { threadId })).agents,
        pick: (threadId, pick) =>
          transport.request("compose.pick", { threadId, ...pick }),
      },
      newThreadPicks: {
        loadProjects: async () =>
          (await transport.request("new_thread.projects", {})).projects,
        load: (projectId, picks) =>
          transport.request("new_thread.options", {
            ...projectParams(projectId),
            ...picks,
          }),
        loadModels: async () =>
          (await transport.request("new_thread.models", {})).agents,
      },
      tasks: {
        load: (projectId, taskId) =>
          transport.request("board.task", { taskId }).then(
            ({ task, description, agent, thread = null }) => ({
              task: {
                ...readTask(task, projectId),
                description,
                agent: readTaskAgent(agent),
              },
              thread,
            }),
            nullIfGone,
          ),
        loadOptions: (agent, size) =>
          transport.request("board.options", {
            agent: writeTaskAgent(agent),
            ...(size ? { size } : {}),
          }),
      },
      streams: createThreadStreams(api, {
        isRunning: (id) =>
          getLists().threads.some((t) => t.id === id && t.state === "running"),
        keepsLateHistory: true,
      }),
      loadRelated: (threadId) =>
        transport.request("threads.related", { threadId }),
      loadThread: (threadId) =>
        transport
          .request("threads.get", { threadId })
          .then(({ thread }) => thread, nullIfGone),
      loadDone: (params) => transport.request("threads.done", params),
    };
  }

  return {
    of: (computerId: string): ThreadHost => {
      const host = hosts.get(computerId) ?? create(computerId);
      hosts.set(computerId, host);
      return host;
    },
    close: client.close,
  };
}

export type ThreadHosts = ReturnType<typeof createThreadHosts>;
