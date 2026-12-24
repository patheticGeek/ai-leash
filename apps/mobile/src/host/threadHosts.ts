import {
  createThreadStreams,
  type ThreadStreams,
} from "@ai-leash/client/threads";
import type { RemoteMethods } from "@ai-leash/core/remote";
import { createHostClient } from "../link/hostClient";
import type { HostLink } from "../link/hostLink";
import { createRemoteHost } from "./remoteHost";
import { createClientTransport } from "./remoteTransport";

export type RelatedThreads = RemoteMethods["threads.related"]["result"];

/** One computer's threads, for the screens. */
export interface ThreadHost {
  /** The transcripts that are open. */
  streams: ThreadStreams;
  /** The threads that belong to one. */
  loadRelated: (threadId: string) => Promise<RelatedThreads>;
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
    return {
      streams: createThreadStreams(createRemoteHost(transport, getLists), {
        isRunning: (id) =>
          getLists().threads.some((t) => t.id === id && t.state === "running"),
        keepsLateHistory: true,
      }),
      loadRelated: (threadId) =>
        transport.request("threads.related", { threadId }),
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
