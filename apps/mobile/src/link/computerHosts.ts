import {
  createThreadStreams,
  type ThreadStreams,
} from "@ai-leash/client/threads";
import { createHostClient, type HostClient } from "@ai-leash/core/host";
import type { HostMethods, HostTopics } from "@ai-leash/core/types";
import type { HostLink } from "./hostLink";
import { createLinkTransport } from "./hostTransport";

/** One of the user's computers, for what a screen asks of it. Whether it has a
 * method or topic: `supports` in core, with its `ComputerLink`. */
export interface ComputerHost {
  host: HostClient<HostMethods, HostTopics>;
  /** Its open threads. */
  streams: ThreadStreams;
}

/** Each computer's, by its id. Made once for the page. */
export function createComputerHosts(link: HostLink) {
  const hosts = new Map<string, ComputerHost>();
  return (computerId: string): ComputerHost => {
    const known = hosts.get(computerId);
    if (known) return known;
    const host = createHostClient(createLinkTransport(link, computerId));
    const added = { host, streams: createThreadStreams(host) };
    hosts.set(computerId, added);
    return added;
  };
}
