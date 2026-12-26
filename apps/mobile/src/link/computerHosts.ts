import {
  createThreadStreams,
  type ThreadStreams,
} from "@ai-leash/client/threads";
import { createTopicStore, type TopicStore } from "@ai-leash/client/topics";
import {
  createHostClient,
  type Drafts,
  type HostClient,
} from "@ai-leash/core/host";
import type { HostMethods, HostTopics } from "@ai-leash/core/types";
import {
  createComputerDrafts,
  createMessageIds,
  type MessageIds,
} from "../drafts";
import { createDemoTransport } from "./demoHost";
import type { HostLink } from "./hostLink";
import { createLinkTransport } from "./hostTransport";

/** One of the user's computers, for what a screen asks of it. Whether it has a
 * method or topic: `supports` in core, with its `ComputerLink`. */
export interface ComputerHost {
  host: HostClient<HostMethods, HostTopics>;
  /** Its open threads. */
  streams: ThreadStreams;
  /** What it tells of anything else. */
  topics: TopicStore;
  /** What's in its message boxes. */
  drafts: Drafts;
  /** What its messages go by until it has them. */
  messageIds: MessageIds;
}

export type ComputerHosts = (computerId: string) => ComputerHost;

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
    const added = {
      host,
      streams: createThreadStreams(host),
      topics: createTopicStore(host),
      drafts: createComputerDrafts(host, computerId),
      messageIds: createMessageIds(computerId),
    };
    hosts.set(computerId, added);
    return added;
  };
}
