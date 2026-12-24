import {
  createThreadStreams,
  type ThreadStreams,
} from "@ai-leash/client/threads";
import type { HostApi, HostSubscription } from "@ai-leash/core/host";
import type {
  AgentModels,
  ComposeOptions,
  ComposePick,
  NewThreadProject,
  RemoteMethods,
  RemoteThread,
} from "@ai-leash/core/remote";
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

/** One computer's threads, for the screens. */
export interface ThreadHost {
  api: HostApi;
  picks: MessagePicks;
  newThreadPicks: NewThreadPicks;
  /** The transcripts that are open. */
  streams: ThreadStreams;
  /** The threads that belong to one. */
  loadRelated: (threadId: string) => Promise<RelatedThreads>;
  /** One the list has, or that's done; null for any other. */
  loadThread: (threadId: string) => Promise<RemoteThread | null>;
  /** A page of the done ones. */
  loadDone: (
    params: RemoteMethods["threads.done"]["params"],
  ) => Promise<RemoteMethods["threads.done"]["result"]>;
}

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
      streams: createThreadStreams(api, {
        isRunning: (id) =>
          getLists().threads.some((t) => t.id === id && t.state === "running"),
        keepsLateHistory: true,
      }),
      loadRelated: (threadId) =>
        transport.request("threads.related", { threadId }),
      loadThread: (threadId) =>
        transport.request("threads.get", { threadId }).then(
          ({ thread }) => thread,
          (e) => {
            if (codeOf(e) === "not_found") return null;
            throw e;
          },
        ),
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
