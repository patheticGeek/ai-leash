// What the user writes in the demo: their messages, a made-up reply to each,
// what waits in the queue, what's picked, and what's in the message boxes.

import { draftKeyOf } from "@ai-leash/core/host";
import type {
  Attachment,
  Draft,
  QueuedMessage,
  Thread,
  ThreadPick,
} from "@ai-leash/core/types";
import { DEMO_AGENTS, DEMO_FILES, demoOptions } from "./demoAgents";
import { type DemoDesk, STEP_MS } from "./demoDesk";
import { type DemoPart, failed, notFound } from "./demoPart";
import { DEMO_PHOTO, DEMO_PHOTO_BASE64, replyStep } from "./demoThreads";

const REPLY =
  "This is the demo, so there's no agent to read that. On your own computer, the thread's agent would get to work on it now, and you'd see what it does here.";
const COMMAND_OUTPUT = "The demo runs no commands. Your own computer does.";
const SUMMARY = "What was said so far, in short. This one is made up.";

type Message = Pick<QueuedMessage, "clientId" | "text" | "attachments">;

const now = () => Math.floor(Date.now() / 1000);

const kindOf = (name: string): Pick<Attachment, "kind" | "mime"> => {
  const image = /\.(png|jpe?g|gif|webp|avif)$/i.exec(name)?.[1].toLowerCase();
  if (image) {
    return { kind: "image", mime: `image/${image.replace("jpg", "jpeg")}` };
  }
  return /\.(txt|md|json|csv|tsx?|jsx?)$/i.test(name)
    ? { kind: "text", mime: "text/plain" }
    : { kind: "file", mime: "application/octet-stream" };
};

/** What one has picked, with `null` where it's taken away. */
type Change = { [K in keyof ThreadPick]: ThreadPick[K] | null };

/** Another agent begins with its own defaults. */
export function withPick(
  before: ThreadPick,
  { permission, ...pick }: Change,
): ThreadPick {
  const isOther = !!pick.agent && pick.agent !== before.agent;
  const kept = isOther ? { permission: before.permission } : before;
  const given = Object.entries(pick)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => [name, value ?? undefined]);
  return {
    ...kept,
    ...Object.fromEntries(given),
    ...(permission ? { permission } : {}),
  };
}

const isSame = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/** `onChange`: something happened by itself. */
export function writing(desk: DemoDesk, onChange: () => void): DemoPart {
  const queues = new Map<string, QueuedMessage[]>();
  const files = new Map<string, { file: Attachment; bytes: string }>();
  // The bytes of the images that are attached, to show them.
  const images = new Map([[DEMO_PHOTO.id, atob(DEMO_PHOTO_BASE64)]]);
  const drafts = new Map<string, Draft>();
  const turns = new Map<string, ReturnType<typeof setInterval>>();
  let ids = 0;

  function find(id: string): Thread {
    const thread = desk.threadOf(id);
    if (!thread) throw notFound("This thread isn't in the demo.");
    return thread;
  }
  const isRunning = (id: string) => find(id).state === "running";

  /** The thread, for what a running turn would come between. */
  function idle(id: string) {
    if (isRunning(id)) {
      throw failed("That works once the agent has finished this turn.");
    }
    const state = desk.takeOver(id);
    if (!state) throw notFound("This thread isn't in the demo.");
    return state;
  }

  const attached = (all: readonly string[] = []) =>
    all.map((id) => {
      const known = files.get(id);
      if (!known) throw notFound("That file is gone. Attach it again.");
      return known.file;
    });

  /** Without a message: the last one once more. */
  function startTurn(id: string, message?: Message) {
    const state = idle(id);
    const at = now();
    if (message) desk.addMessage(id, message);
    else {
      const last = state.items.findLastIndex((item) => item.type === "user");
      desk.replace(id, {
        ...state,
        items: state.items.slice(0, last + 1),
        info: { ...state.info, runningSince: at, errors: undefined },
      });
    }
    desk.change(id, { state: "running", runningSince: at, updatedAt: at });
    const steps = replyStep(REPLY);
    const timer = setInterval(() => {
      const next = steps.shift();
      if (next) desk.play(id, next);
      else {
        endTurn(id, "finished");
        onChange();
      }
    }, STEP_MS);
    turns.set(id, timer);
  }

  function endTurn(id: string, state: "finished" | "idle") {
    clearInterval(turns.get(id));
    turns.delete(id);
    desk.takeOver(id);
    const at = now();
    desk.change(id, {
      state,
      runningSince: undefined,
      updatedAt: at,
      ...(state === "finished" ? { lastReplyAt: at } : {}),
    });
    desk.play(id, { type: "done", payload: null });
  }

  const queueOf = (id: string) => queues.get(id) ?? [];

  function queued(threadId: string, messageId: number): QueuedMessage {
    const message = queueOf(threadId).find((m) => m.id === messageId);
    if (!message) throw notFound("It was sent or removed already.");
    return message;
  }

  /** Takes it out, and returns it. */
  function takeOut(threadId: string, messageId: number): QueuedMessage {
    const message = queued(threadId, messageId);
    const others = queueOf(threadId).filter((m) => m !== message);
    queues.set(threadId, others);
    return message;
  }

  const sent = ({ clientId, text, attachments }: QueuedMessage): Message => ({
    clientId,
    text,
    attachments,
  });

  // One of them by a model on the computer itself.
  const pickOf = ({ id, pick }: Thread): ThreadPick =>
    pick ?? (id === "demo-loose" ? { agent: "ollama" } : {});

  return {
    methods: {
      "threads.send": ({ threadId, clientId, text, attachments }) => {
        const message = { clientId, text, attachments: attached(attachments) };
        if (isRunning(threadId)) {
          const waiting = { id: ++ids, ...message };
          queues.set(threadId, [...queueOf(threadId), waiting]);
        } else startTurn(threadId, message);
        return {};
      },
      "threads.stop": ({ threadId }) => {
        if (isRunning(threadId)) endTurn(threadId, "idle");
        return {};
      },
      "threads.retry": ({ threadId }) => {
        startTurn(threadId);
        return {};
      },
      "threads.run_command": ({ threadId, command }) => {
        idle(threadId);
        const callId = `demo-own-${++ids}`;
        const call = {
          callId,
          name: "run_shell_command",
          arguments: { command },
        };
        const result = { callId, result: COMMAND_OUTPUT };
        desk.play(
          threadId,
          { type: "tool_call", payload: call },
          { type: "tool_result", payload: result },
        );
        return {};
      },
      "threads.clear": ({ threadId }) => {
        desk.replace(threadId, { ...idle(threadId), items: [] });
        return {};
      },
      "threads.compact": ({ threadId }) => {
        desk.replace(threadId, { ...idle(threadId), items: [] });
        const payload = { summary: SUMMARY };
        desk.play(threadId, { type: "compaction", payload });
        return {};
      },
      "threads.connect": () => ({}),
      "threads.pick": ({ threadId, ...pick }) => {
        const before = pickOf(find(threadId));
        desk.change(threadId, { pick: withPick(before, pick) });
        return {};
      },

      "queue.edit": ({ threadId, messageId, text }) => {
        const message = queued(threadId, messageId);
        const change = (m: QueuedMessage) =>
          m === message ? { ...m, text } : m;
        queues.set(threadId, queueOf(threadId).map(change));
        return {};
      },
      "queue.remove": ({ threadId, messageId }) => {
        takeOut(threadId, messageId);
        return {};
      },
      "queue.move": ({ threadId, messageId, index }) => {
        const message = takeOut(threadId, messageId);
        queues.set(threadId, queueOf(threadId).toSpliced(index, 0, message));
        return {};
      },
      "queue.send_now": ({ threadId, messageId }) => {
        const message = takeOut(threadId, messageId);
        if (isRunning(threadId)) endTurn(threadId, "idle");
        startTurn(threadId, sent(message));
        return {};
      },

      "composer.mentionable_threads": ({ threadId, projectId }) => {
        const own = threadId === undefined ? undefined : find(threadId);
        const project = own ? own.projectId : projectId;
        const threads = desk.threads().filter((t) => {
          if (t.id === threadId) return false;
          if (t.mainThreadId) return t.mainThreadId === threadId;
          return t.projectId === project;
        });
        return { threads };
      },
      "composer.mentionable_files": ({ query }) => {
        const words = query.toLowerCase();
        return {
          files: DEMO_FILES.filter((f) => f.path.toLowerCase().includes(words)),
        };
      },

      "uploads.start": ({ name, size }) => {
        const uploadId = `demo-file-${++ids}`;
        const file = { id: uploadId, name, size, ...kindOf(name) };
        files.set(uploadId, { file, bytes: "" });
        return { uploadId };
      },
      // It's kept in the page: nothing leaves it.
      "uploads.piece": ({ uploadId, offset, data }) => {
        const upload = files.get(uploadId);
        if (!upload) throw notFound("Attach that file again.");
        upload.bytes = upload.bytes.slice(0, offset) + atob(data);
        return {};
      },
      "uploads.finish": ({ uploadId }) => {
        const upload = files.get(uploadId);
        if (!upload) throw notFound("Attach that file again.");
        if (upload.bytes.length !== upload.file.size) {
          throw failed("Not all of that file has arrived.");
        }
        if (upload.file.kind === "image") {
          images.set(uploadId, upload.bytes);
          upload.file.path = `/data/attachments/${uploadId}/${upload.file.name}`;
        }
        return { attachment: upload.file };
      },
      "uploads.discard": ({ id }) => {
        files.delete(id);
        return {};
      },

      "attachments.bytes": ({ id, offset = 0 }) => {
        const all = images.get(id);
        if (all === undefined) throw notFound("That image is no longer there.");
        return {
          data: btoa(all.slice(offset)),
          size: all.length,
          version: "1",
        };
      },

      "agents.refresh_models": () => ({}),
      // The demo's models all see images.
      "agents.sees_images": () => ({ seesImages: true }),
      "drafts.save": ({
        text,
        attachments,
        newWorktree,
        updatedAtMs,
        ...of
      }) => {
        const key = draftKeyOf(of);
        const before = drafts.get(key);
        if (before && before.updatedAtMs > updatedAtMs) {
          return { draft: before };
        }
        const files = attached(attachments);
        const draft = { text, attachments: files, newWorktree, updatedAtMs };
        drafts.set(key, draft);
        return { draft };
      },
    },
    topics: {
      agents: {
        state: () => ({
          agents: DEMO_AGENTS,
          defaultAgent: DEMO_AGENTS[0].id,
        }),
        changes: () => [],
      },
      composer: {
        state: ({ threadId, task, pick = {} }) => ({
          // Of a task, what's set for it and then what's picked here.
          options: demoOptions(
            threadId
              ? pickOf(find(threadId))
              : withPick(task?.pick ?? {}, pick),
          ),
          queue: threadId ? queueOf(threadId) : [],
        }),
        changes: ({ options, queue }, before) => [
          ...(isSame(options, before.options)
            ? []
            : [{ type: "options" as const, options }]),
          ...(isSame(queue, before.queue)
            ? []
            : [{ type: "queue" as const, queue }]),
        ],
      },
      draft: {
        state: (of) => ({ draft: drafts.get(draftKeyOf(of)) }),
        changes: ({ draft }) =>
          draft ? [{ type: "changed" as const, draft }] : [],
      },
    },
    // What waited for a turn that has ended by itself goes now.
    settle: () => {
      for (const [id, [next, ...rest]] of queues) {
        if (!next || desk.threadOf(id)?.state !== "finished") continue;
        queues.set(id, rest);
        startTurn(id, sent(next));
      }
    },
    forget: () => {
      for (const timer of turns.values()) clearInterval(timer);
      for (const kept of [turns, queues, files, drafts]) kept.clear();
    },
  };
}
