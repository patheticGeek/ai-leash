// What the user writes in the demo: their messages, a made-up reply to each,
// what waits in the queue and what's picked. A thread they write in is theirs
// from then on, and what the script has yet to say of its turns is left out.

import type {
  ComposeMethods,
  ComposePick,
  MentionedThread,
  RemoteAttachment,
  RemoteQueuedMessage,
  RemoteThread,
  RemoteTopic,
  TopicEvent,
  TranscriptItem,
} from "@ai-leash/core/remote";
import { DEMO_AGENTS, demoOptions, findDemoFiles } from "./demoAgents";
import { DEMO_THREADS, inWords } from "./demoThreads";
import type { ComputerLink } from "./hostLink";

const REPLY =
  "This is the demo, so there's no agent to read that. On your own computer, the thread's agent would get to work on it now, and you'd see what it does here.";
const COMMAND_OUTPUT = "The demo runs no commands. Your own computer does.";
const SUMMARY = "What was said so far, in short. This one is made up.";
const BUSY = "That works once the agent has finished this turn.";

/** Null: what it's about isn't there. Throws what the user is to know. */
export type ComposeAnswers = {
  [M in keyof ComposeMethods]: (
    demo: ComputerLink,
    params: ComposeMethods[M]["params"],
  ) => ComposeMethods[M]["result"] | null;
};

interface OwnThread {
  items: TranscriptItem[];
  nextId: number;
  row: Pick<
    RemoteThread,
    "state" | "runningSince" | "lastReplyAt" | "updatedAt"
  >;
  timer?: ReturnType<typeof setInterval>;
}

type Message = Pick<RemoteQueuedMessage, "text" | "attachments">;

const now = () => Math.floor(Date.now() / 1000);

const kindOf = (name: string): Pick<RemoteAttachment, "kind" | "mime"> => {
  const image = /\.(png|jpe?g|gif|webp|avif)$/i.exec(name)?.[1].toLowerCase();
  if (image) {
    return { kind: "image", mime: `image/${image.replace("jpg", "jpeg")}` };
  }
  return /\.(txt|md|json|csv|tsx?|jsx?)$/i.test(name)
    ? { kind: "text", mime: "text/plain" }
    : { kind: "file", mime: "application/octet-stream" };
};

export type DemoWriting = ReturnType<typeof createDemoWriting>;

export function createDemoWriting({
  stepMs,
  itemsOf,
  tell,
  onChange,
}: {
  /** Between two things that happen. */
  stepMs: number;
  /** What the script has in a thread by now. */
  itemsOf: (demo: ComputerLink, id: string) => TranscriptItem[] | null;
  tell: <T extends RemoteTopic>(topic: T, event: TopicEvent<T>) => void;
  /** A thread's row is another (`rowOf`), or one waits to be sent. */
  onChange: () => void;
}) {
  const own = new Map<string, OwnThread>();
  const queues = new Map<string, RemoteQueuedMessage[]>();
  /** The threads they started, latest first. */
  let created: RemoteThread[] = [];
  const picked = new Map<string, ComposePick>();
  const files = new Map<string, RemoteAttachment & { received: number }>();
  let ids = 0;

  const rowOf = (thread: RemoteThread): RemoteThread => ({
    ...thread,
    ...own.get(thread.id)?.row,
  });
  const find = (demo: ComputerLink, id: string) => {
    const thread = demo.threads.find((t) => t.id === id);
    return thread && rowOf(thread);
  };
  const stateOf = (demo: ComputerLink, id: string) =>
    own.get(id)?.row.state ?? find(demo, id)?.state;
  const isThere = (demo: ComputerLink, id: string) =>
    DEMO_THREADS[id] !== undefined ||
    own.has(id) ||
    find(demo, id) !== undefined;

  /** The thread, as the user's own from here on. */
  function takeOver(demo: ComputerLink, id: string): OwnThread {
    const known = own.get(id);
    if (known) return known;
    const items = itemsOf(demo, id) ?? [];
    const thread = {
      items,
      nextId: (items.at(-1)?.id ?? 0) + 1,
      row: {
        state: "idle" as const,
        runningSince: null,
        lastReplyAt: find(demo, id)?.lastReplyAt ?? null,
        updatedAt: now(),
      },
    };
    own.set(id, thread);
    return thread;
  }

  const base = (thread: OwnThread) => ({ id: thread.nextId++, at: now() });

  /** `message` null: the last one once more. */
  function startTurn(demo: ComputerLink, id: string, message: Message | null) {
    const thread = takeOver(demo, id);
    const topic = `thread:${id}` as const;
    if (message) {
      thread.items.push({ type: "user", ...base(thread), ...message });
      tell(topic, { type: "user", ...message });
    }
    const startedAt = now();
    thread.row = {
      ...thread.row,
      state: "running",
      runningSince: startedAt,
      updatedAt: startedAt,
    };
    const words = inWords(REPLY);
    let said = 0;
    thread.timer = setInterval(() => {
      if (said === 0) tell(topic, { type: "message_break" });
      if (said < words.length) {
        tell(topic, { type: "text", text: words[said++] });
        return;
      }
      thread.items.push({
        type: "reply",
        ...base(thread),
        text: REPLY,
        turnSeconds: now() - startedAt,
      });
      endTurn(id, thread, "finished");
    }, stepMs);
    onChange();
  }

  function endTurn(id: string, thread: OwnThread, state: "finished" | "idle") {
    clearInterval(thread.timer);
    const at = now();
    thread.row = {
      state,
      runningSince: null,
      lastReplyAt: state === "finished" ? at : thread.row.lastReplyAt,
      updatedAt: at,
    };
    tell(`thread:${id}`, { type: "done" });
    onChange();
  }

  function stop(demo: ComputerLink, id: string) {
    if (stateOf(demo, id) === "running") {
      endTurn(id, takeOver(demo, id), "idle");
    }
  }

  const queueOf = (id: string) => queues.get(id) ?? [];

  function setQueue(id: string, messages: RemoteQueuedMessage[]) {
    queues.set(id, messages);
    tell(`compose:${id}`, { type: "queue", messages });
  }

  /** Null when it was sent or removed meanwhile. */
  function onQueued(
    { threadId, messageId }: { threadId: string; messageId: number },
    change: (
      message: RemoteQueuedMessage,
      others: RemoteQueuedMessage[],
    ) => RemoteQueuedMessage[],
  ) {
    const message = queueOf(threadId).find((m) => m.id === messageId);
    if (!message) return null;
    const others = queueOf(threadId).filter((m) => m !== message);
    setQueue(threadId, change(message, others));
    return message;
  }

  const done = {};
  const doneIf = (is: unknown) => (is ? done : null);

  /** For what a running turn would come between. */
  function idle(demo: ComputerLink, id: string) {
    if (stateOf(demo, id) === "running") throw new Error(BUSY);
    return isThere(demo, id) ? takeOver(demo, id) : null;
  }

  /** Something else is in the thread now. */
  function replace(id: string, thread: OwnThread, items: TranscriptItem[]) {
    thread.items = items;
    tell(`thread:${id}`, { type: "history_changed" });
    return done;
  }

  /** A project's threads, or those without one. */
  const mentionable = (
    demo: ComputerLink,
    projectId: string | null,
  ): MentionedThread[] =>
    demo.threads
      .filter((t) => t.projectId === projectId)
      .map(({ id, title, taskNumber, isBoard }) => ({
        id,
        title: title ?? undefined,
        taskNumber: taskNumber ?? undefined,
        isBoard,
      }));

  const answers: ComposeAnswers = {
    "compose.send": (demo, { threadId, text, attachments = [] }) => {
      if (!isThere(demo, threadId)) return null;
      const attached = attachments.map((id) => {
        const file = files.get(id);
        if (!file) throw new Error("That file is gone. Attach it again.");
        const { received: _, ...attachment } = file;
        return attachment;
      });
      const message = {
        text,
        ...(attached.length > 0 ? { attachments: attached } : {}),
      };
      if (stateOf(demo, threadId) === "running") {
        const queued = { id: ++ids, ...message };
        setQueue(threadId, [...queueOf(threadId), queued]);
      } else startTurn(demo, threadId, message);
      return done;
    },
    "compose.stop": (demo, { threadId }) => {
      stop(demo, threadId);
      return doneIf(isThere(demo, threadId));
    },
    "compose.retry": (demo, { threadId }) => {
      const thread = idle(demo, threadId);
      if (!thread) return null;
      const last = thread.items.findLastIndex((i) => i.type === "user");
      thread.items = thread.items.slice(0, last + 1);
      startTurn(demo, threadId, null);
      return done;
    },
    "compose.run_command": (demo, { threadId, command }) => {
      const thread = idle(demo, threadId);
      if (!thread) return null;
      const call = {
        callId: `demo-own-${++ids}`,
        name: "run_shell_command",
        arguments: { command },
      };
      const result = COMMAND_OUTPUT;
      thread.items.push({ type: "tool", ...base(thread), call, result });
      const topic = `thread:${threadId}` as const;
      tell(topic, { type: "tool_call", call });
      tell(topic, { type: "tool_result", callId: call.callId, result });
      return done;
    },
    "compose.clear": (demo, { threadId }) => {
      const thread = idle(demo, threadId);
      return thread && replace(threadId, thread, []);
    },
    "compose.compact": (demo, { threadId }) => {
      const thread = idle(demo, threadId);
      if (!thread) return null;
      const summary = {
        type: "compaction" as const,
        ...base(thread),
        summary: SUMMARY,
      };
      return replace(threadId, thread, [summary]);
    },

    "compose.queue": (_demo, { threadId }) => ({
      messages: queueOf(threadId),
    }),
    "compose.queue_edit": (_demo, { text, ...item }) =>
      doneIf(
        onQueued(item, (message) =>
          queueOf(item.threadId).map((m) =>
            m === message ? { ...m, text } : m,
          ),
        ),
      ),
    "compose.queue_remove": (_demo, item) =>
      doneIf(onQueued(item, (_, others) => others)),
    "compose.queue_move": (_demo, { index, ...item }) =>
      doneIf(
        onQueued(item, (message, others) => [
          ...others.slice(0, index),
          message,
          ...others.slice(index),
        ]),
      ),
    "compose.queue_send_now": (demo, item) => {
      const message = onQueued(item, (_, others) => others);
      if (!message) return null;
      stop(demo, item.threadId);
      const { id: _, ...sent } = message;
      startTurn(demo, item.threadId, sent);
      return done;
    },

    "compose.options": (demo, { threadId }) =>
      isThere(demo, threadId) ? optionsOf(threadId) : null,
    "compose.models": () => ({ agents: DEMO_AGENTS }),
    "compose.pick": (demo, { threadId, ...pick }) => {
      if (!isThere(demo, threadId)) return null;
      const was = optionsOf(threadId);
      // Another agent begins with its own defaults.
      const isOther = pick.agent !== undefined && pick.agent !== was.agent.id;
      picked.set(threadId, {
        ...(isOther ? {} : pickOf(threadId)),
        ...pick,
      });
      return optionsOf(threadId);
    },

    "compose.files": (_demo, { query }) => ({ files: findDemoFiles(query) }),
    "compose.threads": (demo, { threadId }) => {
      const thread = find(demo, threadId);
      const others = mentionable(demo, thread?.projectId ?? null);
      return {
        threads: [
          ...others.filter((t) => t.id !== threadId),
          ...(DEMO_THREADS[threadId]?.sideThreads ?? []).map(
            ({ id, title }) => ({ id, title, isSide: true }),
          ),
        ],
      };
    },

    "compose.upload_start": (_demo, { name, size }) => {
      const uploadId = `demo-file-${++ids}`;
      files.set(uploadId, {
        id: uploadId,
        name,
        size,
        ...kindOf(name),
        received: 0,
      });
      return { uploadId };
    },
    // Only how much it is counts: nothing leaves the page.
    "compose.upload_piece": (_demo, { uploadId, offset, data }) => {
      const file = files.get(uploadId);
      if (file) file.received = offset + atob(data).length;
      return doneIf(file);
    },
    "compose.upload_finish": (_demo, { uploadId }) => {
      const file = files.get(uploadId);
      if (!file) return null;
      const { received, ...attachment } = file;
      if (received !== file.size) {
        throw new Error("Not all of that file has arrived.");
      }
      return { attachment };
    },
    "compose.upload_discard": (_demo, { id }) => {
      files.delete(id);
      return done;
    },
    "compose.new_session": (demo, { threadId }) =>
      isThere(demo, threadId) ? done : null,
    // The demo's models all see images.
    "compose.sees_images": (demo, { threadId }) =>
      isThere(demo, threadId) ? { seesImages: true } : null,
  };

  const pickOf = (id: string): ComposePick =>
    // One of them by a model on the computer itself.
    picked.get(id) ?? (id === "demo-loose" ? { agent: "ollama" } : {});
  const optionsOf = (id: string) => demoOptions(pickOf(id));

  return {
    answers,
    mentionable,
    /** Those of the files sent up that are still there. */
    attached: (ids: readonly string[]): RemoteAttachment[] =>
      ids.flatMap((id) => {
        const file = files.get(id);
        if (!file) return [];
        const { received: _, ...attachment } = file;
        return [attachment];
      }),
    /** What there is, with what the user started and wrote. */
    rowsOf: (threads: readonly RemoteThread[]) =>
      [...created, ...threads].map(rowOf),
    /** A thread of the user's own, with what it begins with. */
    create: (
      demo: ComputerLink,
      row: RemoteThread,
      { agent, model, effort, mode, permission }: ComposePick,
      first: { text: string; attachments?: string[]; command?: string },
    ) => {
      const threadId = row.id;
      const withIt = { ...demo, threads: [row, ...demo.threads] };
      const { command, ...message } = first;
      if (command) {
        answers["compose.run_command"](withIt, { threadId, command });
      } else answers["compose.send"](withIt, { threadId, ...message });
      picked.set(threadId, { agent, model, effort, mode, permission });
      created = [row, ...created];
      onChange();
    },
    /** One that nothing was written in yet. */
    createEmpty: (demo: ComputerLink, row: RemoteThread) => {
      takeOver(demo, row.id);
      created = [row, ...created];
      onChange();
    },
    /** An empty one, which has no row either. */
    openSideThread: takeOver,
    /** Ends its turn, if one runs. */
    stop,
    /** Has the turn that stopped go on, as a computer does: with a message. */
    goOn: (demo: ComputerLink, id: string, text: string) =>
      startTurn(demo, id, { text }),
    /** What's in a thread the user wrote in; undefined for the others. */
    itemsOf: (id: string) => own.get(id)?.items,
    /** Also of a side thread, which has no row. */
    runningSince: (id: string) => own.get(id)?.row.runningSince ?? undefined,
    /** Sends what waited for a turn that has ended by itself. */
    sendQueued: (demo: ComputerLink) => {
      for (const [id, [next, ...rest]] of [...queues]) {
        if (!next || stateOf(demo, id) !== "finished") continue;
        setQueue(id, rest);
        const { id: _, ...message } = next;
        startTurn(demo, id, message);
      }
    },
    /** The demo is gone. */
    forget: () => {
      for (const { timer } of own.values()) clearInterval(timer);
      for (const kept of [own, queues, picked, files]) kept.clear();
      created = [];
    },
  };
}
