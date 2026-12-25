import type { HostSubscription } from "@ai-leash/core/host";

/** What `remoteHost` needs of the connection to one computer: its request
 * channel. The plugin sends and receives; this says nothing of what's in it. */
export interface RemoteTransport {
  /** The computer's `result`. Rejects with its `error` (`{ code, message }`),
   * and when there's no connection. */
  request: (method: string, params: object) => Promise<unknown>;
  /** Hears a topic's events until closed, over every reconnect. `onMissed`
   * says some may be lost: after a reconnect, or when the computer dropped the
   * subscription because the phone fell behind. By then it's subscribed again,
   * so what's read from there on misses nothing. `ready` once it's asked for. */
  subscribe: (
    topic: string,
    onEvent: (payload: unknown) => void,
    onMissed: () => void,
  ) => HostSubscription;
}
