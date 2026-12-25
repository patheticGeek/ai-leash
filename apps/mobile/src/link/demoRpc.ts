// What the demo's computer answers when it's asked for something, on the
// phone and in a browser alike: from what its script has said so far. The
// plugin's `DemoTransport` leaves these messages to the page.

import type {
  ClientMessage,
  HostMessage,
  RemoteMethod,
  RemoteMethods,
} from "@ai-leash/core/remote";
import type { ComputerLink } from "./hostLink";

/** Null: what it's about isn't there. */
const ANSWERS: {
  [M in RemoteMethod]: (
    demo: ComputerLink,
    params: RemoteMethods[M]["params"],
  ) => RemoteMethods[M]["result"] | null;
} = {
  "threads.get": ({ threads }, { threadId }) => {
    const thread = threads.find((t) => t.id === threadId);
    return thread ? { thread } : null;
  },
};

function respond(
  demo: ComputerLink,
  { id, method, params }: ClientMessage & { type: "request" },
): HostMessage {
  const failed = (code: "unknown_method" | "not_found", message: string) =>
    ({ type: "response", id, error: { code, message } }) as const;
  if (!(method in ANSWERS)) {
    return failed("unknown_method", "The demo can't do that.");
  }
  const result = ANSWERS[method as RemoteMethod](demo, params as never);
  return result
    ? { type: "response", id, result }
    : failed("not_found", "That isn't in the demo.");
}

/** What the demo says on a topic as it is now, to tell when that changes. */
function eventOn(demo: ComputerLink, topic: string): string | undefined {
  const thread = demo.threads.find((t) => `thread:${t.id}` === topic);
  return thread && JSON.stringify({ type: "thread", thread });
}

export function createDemoRpc(say: (message: HostMessage) => void) {
  /** The topics followed, with what was last said on each. */
  const topics = new Map<string, string | undefined>();
  return {
    /** Whether it's a message for it. Throws when there's no connection. */
    hear: (demo: ComputerLink | undefined, message: ClientMessage): boolean => {
      const { type } = message;
      const isForIt =
        type === "request" || type === "subscribe" || type === "unsubscribe";
      if (!isForIt) return false;
      if (demo?.phase !== "connected") throw new Error("Not connected");
      if (type === "request") say(respond(demo, message));
      else if (type === "subscribe") {
        topics.set(message.topic, eventOn(demo, message.topic));
      } else topics.delete(message.topic);
      return true;
    },
    /** The demo's state changed. */
    update: (demo: ComputerLink | undefined) => {
      if (demo?.phase !== "connected") return topics.clear();
      for (const [topic, last] of topics) {
        const now = eventOn(demo, topic);
        if (now === last) continue;
        topics.set(topic, now);
        if (now) say({ type: "event", topic, payload: JSON.parse(now) });
      }
    },
  };
}
