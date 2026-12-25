import type { TopicHandlers, Transport } from "@ai-leash/core/host";
import type { FromHost } from "@ai-leash/core/types";
import { Channel, invoke } from "@tauri-apps/api/core";

type Handlers = Required<TopicHandlers<unknown, unknown>>;

// The host API over Tauri's IPC (`src-tauri/src/commands/host.rs`). Everything
// this page follows comes through one channel; the host ends all of it when
// another page is loaded, which it knows by `page`.
export function createWindowTransport(): Transport {
  const page = crypto.randomUUID();
  const following = new Map<string, Handlers>();
  let channel: Channel<FromHost> | undefined;
  let lastId = 0;

  function receive(message: FromHost) {
    if (message.type !== "event") return;
    const { id, state, events, error } = message;
    const handlers = following.get(id);
    if (!handlers) return;
    if (state !== undefined) handlers.onState(state);
    if (events) handlers.onEvents(events);
    if (error) end(id, error);
  }

  function end(id: string, error: unknown) {
    const handlers = following.get(id);
    following.delete(id);
    handlers?.onError(error as Parameters<Handlers["onError"]>[0]);
  }

  return {
    request: (method, params) =>
      invoke("host_request", {
        request: { id: String(++lastId), method, params },
      }),

    subscribe(topic, params, handlers) {
      channel ??= new Channel(receive);
      const id = String(++lastId);
      following.set(id, handlers);
      const asked = invoke("host_subscribe", {
        page,
        channel,
        subscribe: { id, topic, params },
      });
      asked.catch((error) => end(id, error));
      return () => {
        if (!following.delete(id)) return;
        // After the other, or it would find nothing to end.
        void asked
          .then(() => invoke("host_unsubscribe", { page, id }))
          .catch(() => {});
      };
    },
  };
}
