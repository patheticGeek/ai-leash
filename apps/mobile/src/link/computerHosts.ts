import {
  createThreadStreams,
  type ThreadStreams,
} from "@ai-leash/client/threads";
import {
  createThreadLoader,
  createTopicStore,
  THREADS,
  type ThreadLoader,
  type TopicStore,
} from "@ai-leash/client/topics";
import {
  createHostClient,
  type Drafts,
  type HostClient,
} from "@ai-leash/core/host";
import type { HostMethods, HostTopics } from "@ai-leash/core/types";
import { NO_THREADS } from "@ai-leash/core/workspace";
import {
  createComputerDrafts,
  createMessageIds,
  type MessageIds,
} from "../drafts";
import { createDemoTransport } from "./demoHost";
import type { HostLink } from "./hostLink";
import { createLinkTransport } from "./hostTransport";
import { createKept, type Kept } from "./kept";

/** One of the user's computers, for what a screen asks of it. Whether it has a
 * method or topic: `supports` in core, with its `ComputerLink`. */
export interface ComputerHost {
  host: HostClient<HostMethods, HostTopics>;
  /** Its open threads. */
  streams: ThreadStreams;
  /** What it tells of anything else. */
  topics: TopicStore;
  /** Its threads that `topics` only have once they're asked for. */
  loader: ThreadLoader;
  /** What's in its message boxes. */
  drafts: Drafts;
  /** What its messages go by until it has them. */
  messageIds: MessageIds;
  /** What the phone keeps of it to read without it. */
  kept?: Kept;
}

export type ComputerHosts = (computerId: string) => ComputerHost;

export function createComputerHost(
  host: ComputerHost["host"],
  computerId: string,
  kept?: Kept,
): ComputerHost {
  const topics = createTopicStore(host);
  return {
    host,
    kept,
    streams: createThreadStreams(host, kept?.threads),
    topics,
    loader: createThreadLoader(host, {
      read: () => topics.read(THREADS, {}).value ?? NO_THREADS,
      update: (change) => topics.update(THREADS, {}, change),
    }),
    drafts: createComputerDrafts(host, computerId),
    messageIds: createMessageIds(computerId),
  };
}

/** Each computer's, by its id. Made once for the page. */
export function createComputerHosts(link: HostLink): ComputerHosts {
  const hosts = new Map<string, ComputerHost>();
  return (computerId) => {
    const known = hosts.get(computerId);
    if (known) return known;
    const computers = link.getState()?.computers ?? [];
    const isDemo = computers.some((c) => c.id === computerId && c.isDemo);
    const host = createHostClient(
      (isDemo ? createDemoTransport : createLinkTransport)(link, computerId),
    );
    const added = createComputerHost(
      host,
      computerId,
      createKept(link, computerId),
    );
    // After the transport's own listeners, so what it still had is in.
    keepWhenLeft(link, computerId, added.streams);
    hosts.set(computerId, added);
    return added;
  };
}

/** Keeps a computer's open threads once nothing more will be told of them: the
 * connection is gone, or the app is put away, after which Android may end it. */
function keepWhenLeft(
  link: HostLink,
  computerId: string,
  streams: ThreadStreams,
) {
  const isConnected = () =>
    link.getState()?.computers.find((c) => c.id === computerId)?.phase ===
    "connected";
  let wasConnected = isConnected();
  link.subscribe(() => {
    const is = isConnected();
    if (wasConnected && !is) streams.keep();
    wasConnected = is;
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) streams.keep();
  });
}
