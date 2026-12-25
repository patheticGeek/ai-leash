import type { Transport } from "@ai-leash/core/host";
import type { FromHost } from "@ai-leash/core/types";
import { Channel, invoke } from "@tauri-apps/api/core";

type Handlers = Parameters<Transport["subscribe"]>[2];

interface Asked {
  resolve: (result: unknown) => void;
  reject: (error: unknown) => void;
}

// How long to gather what was taken before telling the host, about a frame.
// Until it knows, the host only sends so much, and joins the rest. A timer
// rather than `requestAnimationFrame`, which stops while the window is hidden.
const ACK_MS = 16;

// The host API over Tauri's IPC (`src-tauri/src/commands/host.rs`). Answers
// and everything this page follows come through one channel, so in the order
// they were told. The host ends all of it when another page is loaded, which it
// knows by `page`.
export function createWindowTransport(): Transport {
  const page = crypto.randomUUID();
  const following = new Map<string, Handlers>();
  const asked = new Map<string, Asked>();
  let channel: Channel<FromHost> | undefined;
  let lastId = 0;
  let taken = 0;
  let isAcking = false;

  function receive(message: FromHost) {
    taken++;
    ackSoon();
    if (message.type === "event") {
      const { id, state, events, error } = message;
      const handlers = following.get(id);
      if (!handlers) return;
      if (state !== undefined) handlers.onState(state);
      if (events) handlers.onEvents(events);
      if (error) end(id, error);
    } else if (message.type === "response") {
      const { id, result, error } = message;
      const waiting = asked.get(id);
      asked.delete(id);
      if (error) waiting?.reject(error);
      else waiting?.resolve(result);
    }
  }

  function ackSoon() {
    if (isAcking) return;
    isAcking = true;
    setTimeout(() => {
      isAcking = false;
      invoke("host_ack", { page, taken }).catch(console.error);
    }, ACK_MS);
  }

  function end(id: string, error: unknown) {
    const handlers = following.get(id);
    following.delete(id);
    handlers?.onError(error);
  }

  // Makes the call that has the host answer through the channel.
  function call(command: string, args: Record<string, unknown>) {
    channel ??= new Channel(receive);
    return invoke(command, { page, channel, ...args });
  }

  return {
    request: (method, params) =>
      new Promise((resolve, reject) => {
        const id = String(++lastId);
        asked.set(id, { resolve, reject });
        const request = { id, method, params };
        call("host_request", { request }).catch((error) => {
          asked.delete(id);
          reject(error);
        });
      }),

    subscribe(topic, params, handlers) {
      const id = String(++lastId);
      following.set(id, handlers);
      const subscribed = call("host_subscribe", {
        subscribe: { id, topic, params },
      });
      subscribed.catch((error) => end(id, error));
      return () => {
        if (!following.delete(id)) return;
        // After the other, or it would find nothing to end.
        void subscribed
          .then(() => invoke("host_unsubscribe", { page, id }))
          .catch(() => {});
      };
    },
  };
}
