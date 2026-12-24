import type { HostSubscription } from "@ai-leash/core/host";
import type {
  RemoteMethod,
  RemoteMethods,
  RemoteTopic,
  TopicEvent,
} from "@ai-leash/core/remote";
import type { HostClient } from "../link/hostClient";

/** What `remoteHost` needs of the connection to one computer: its request
 * channel. */
export interface RemoteTransport {
  /** Rejects with the computer's `error` (`{ code, message }`), and when
   * there's no connection. */
  request: <M extends RemoteMethod>(
    method: M,
    params: RemoteMethods[M]["params"],
  ) => Promise<RemoteMethods[M]["result"]>;
  /** Hears a topic's events until closed, over every reconnect. `onMissed`
   * says some may be lost: after a reconnect, or when the computer dropped the
   * subscription because the phone fell behind. By then it's subscribed again,
   * so what's read from there on misses nothing. */
  subscribe: <T extends RemoteTopic>(
    topic: T,
    onEvent: (event: TopicEvent<T>) => void,
    onMissed: () => void,
  ) => HostSubscription;
}

/** One computer's, over the link all of them share. */
export function createClientTransport(
  client: HostClient,
  computerId: string,
): RemoteTransport {
  return {
    request: (method, params) => client.request(computerId, method, params),
    subscribe: (topic, onEvent, onMissed) => {
      let resolve = () => {};
      let reject = (_error: Error) => {};
      const ready = new Promise<void>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      // Whoever doesn't wait for it hasn't left an error unhandled.
      ready.catch(() => {});
      let isSettled = false;
      const close = client.subscribe(computerId, topic, {
        onEvent,
        onStart: () => {
          // Also when it was refused before: nothing was heard until now.
          if (isSettled) return onMissed();
          isSettled = true;
          resolve();
        },
        onError: (error) => {
          isSettled = true;
          reject(error);
        },
      });
      return { ready, close };
    },
  };
}
