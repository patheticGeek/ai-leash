// What the demo's computer answers when it's asked for something, on the
// phone and in a browser alike: from what its script has said so far, and
// what's in its threads (`demoThreads`). The plugin's `DemoTransport` leaves
// these messages to the page. What the user writes is `demoWriting`'s,
// what they start `demoNewThread`'s, what they do to a thread itself
// `demoThreadActions`'s, the boards are `demoBoard`'s, what's in the
// checkouts `demoFiles`'s, their branches `demoGit`'s and what changed there `demoReview`'s, what's
// about usage limits is `demoUsage`'s, the drafts are `demoDrafts`'s and the
// preferences `demoPreferences`'s.

import type {
  ClientMessage,
  HostMessage,
  RemoteMethod,
  RemoteMethods,
  RemoteThread,
  RemoteTopic,
  RpcErrorCode,
  TopicEvent,
  TranscriptItem,
} from "@ai-leash/core/remote";
import { type BoardAnswers, createDemoBoard } from "./demoBoard";
import { createDemoDrafts, type DraftsAnswers } from "./demoDrafts";
import { createDemoFiles, type FilesAnswers } from "./demoFiles";
import { createDemoGit, type GitAnswers } from "./demoGit";
import { createDemoNewThread, type NewThreadAnswers } from "./demoNewThread";
import {
  createDemoPreferences,
  type PreferencesAnswers,
} from "./demoPreferences";
import { createDemoReview, type ReviewAnswers } from "./demoReview";
import {
  createDemoThreadActions,
  type ThreadActionsAnswers,
  terminalsOf,
} from "./demoThreadActions";
import { DEMO_THREADS, type DemoItem } from "./demoThreads";
import { createDemoUsage, type UsageAnswers } from "./demoUsage";
import { type ComposeAnswers, createDemoWriting } from "./demoWriting";
import type { ComputerLink } from "./hostLink";

/** Between two things an agent does, while one looks. */
const STEP_MS = 700;
/** Fewer than a computer sends, so that the demo has a second page too. */
const PAGE = 8;
const CONTEXT_LENGTH = 200_000;
const TOKENS_PER_ITEM = 2600;

type Answers = {
  /** Null: what it's about isn't there. */
  [M in Exclude<
    RemoteMethod,
    | keyof BoardAnswers
    | keyof ComposeAnswers
    | keyof DraftsAnswers
    | keyof FilesAnswers
    | keyof GitAnswers
    | keyof NewThreadAnswers
    | keyof PreferencesAnswers
    | keyof ReviewAnswers
    | keyof ThreadActionsAnswers
    | keyof UsageAnswers
  >]: (
    demo: ComputerLink,
    params: RemoteMethods[M]["params"],
  ) => RemoteMethods[M]["result"] | null;
} & BoardAnswers &
  ComposeAnswers &
  DraftsAnswers &
  FilesAnswers &
  GitAnswers &
  NewThreadAnswers &
  PreferencesAnswers &
  ReviewAnswers &
  ThreadActionsAnswers &
  UsageAnswers;

const find = (demo: ComputerLink, id: string) =>
  demo.threads.find((t) => t.id === id);

/** `onChange`: the demo looks different (`shown`). `update` is to follow. */
export function createDemoRpc(
  say: (message: HostMessage) => void,
  onChange: () => void,
) {
  const startedAt = Math.floor(Date.now() / 1000);
  /** How many of a thread's live steps were done. */
  const stepsDone = new Map<string, number>();
  /** The topics followed: the thread as it was last said, and what stops its
   * agent. */
  const topics = new Map<
    string,
    { said: RemoteThread | undefined; stop: () => void }
  >();

  const tell = <T extends RemoteTopic>(topic: T, payload: TopicEvent<T>) => {
    if (topics.has(topic)) say({ type: "event", topic, payload });
  };
  const writing = createDemoWriting({
    stepMs: STEP_MS,
    itemsOf: scriptItemsOf,
    tell,
    onChange,
  });
  const git = createDemoGit(onChange);
  const newThread = createDemoNewThread(writing, git);
  const actions = createDemoThreadActions(writing, onChange);
  const usage = createDemoUsage(writing, tell);
  const review = createDemoReview({ writing, tell });
  const files = createDemoFiles(review);
  const drafts = createDemoDrafts(writing, tell);
  const preferences = createDemoPreferences();
  const board = createDemoBoard({
    writing,
    finishThread: (demo, threadId, isConfirmed) =>
      actions.answers["thread_actions.set_done"](demo, {
        threadId,
        isDone: true,
        ...(isConfirmed ? { confirmedTaskId: `task-${threadId}` } : {}),
      }),
    removeProject: actions.removeProject,
    onChange,
  });
  /** The boards followed, by topic: how each was last said to be. */
  const boards = new Map<`board:${string}`, string>();
  const itemsOf = (demo: ComputerLink, id: string) =>
    writing.itemsOf(id) ?? scriptItemsOf(demo, id);

  function scriptItemsOf(
    demo: ComputerLink,
    id: string,
  ): TranscriptItem[] | null {
    const thread = DEMO_THREADS[id];
    const row = find(demo, id);
    if (!thread) return row ? [] : null;
    const { items, live = [], closing } = thread;
    const isDone = row?.state === "finished" && closing !== undefined;
    const steps = live.slice(0, isDone ? undefined : (stepsDone.get(id) ?? 0));
    const all: DemoItem[] = [...items, ...steps.map((s) => s.item)];
    const saved = all.map((item, i) => ({
      ...item,
      id: i + 1,
      at: startedAt + item.at,
    }));
    if (!isDone) return saved;
    const at = row.updatedAt;
    return [
      ...saved,
      { type: "reply", id: saved.length + 1, at, text: closing },
    ];
  }

  const answers: Answers = {
    ...writing.answers,
    ...newThread.answers,
    ...actions.answers,
    ...usage.answers,
    ...board.answers,
    ...review.answers,
    ...files.answers,
    ...git.answers,
    ...drafts.answers,
    ...preferences.answers,
    "threads.get": (demo, { threadId }) => {
      const thread = find(demo, threadId);
      return thread ? { thread } : null;
    },
    "threads.done": (demo, params) => actions.donePage(demo, params),
    "threads.history": (demo, { threadId, before = Infinity }) => {
      const items = itemsOf(demo, threadId)?.filter((i) => i.id < before);
      if (!items) return null;
      let first = Math.max(0, items.length - PAGE);
      // As a computer does: from where a turn begins.
      while (first > 0 && items[first].type !== "user") first--;
      return {
        items: items.slice(first),
        ...(first > 0 ? { before: items[first].id } : {}),
      };
    },
    "threads.status": (demo, { threadId }) => {
      const row = find(demo, threadId);
      if (!row && !DEMO_THREADS[threadId]) return null;
      const items = itemsOf(demo, threadId) ?? [];
      return {
        ...(items.length > 0
          ? {
              usage: {
                promptTokens: items.length * TOKENS_PER_ITEM,
                contextLength: CONTEXT_LENGTH,
              },
            }
          : {}),
        ...(row ? { rateLimit: usage.limitOf(row) } : {}),
      };
    },
    "threads.related": (demo, { threadId }) => {
      const row = find(demo, threadId);
      const thread = DEMO_THREADS[threadId];
      if (!row && !thread) return null;
      const running = row?.runningSubAgents ?? 0;
      return actions.relatedOf(threadId, {
        subAgents: (thread?.subAgents ?? []).map(
          ({ id, description, at, model, effort }, i) => ({
            id,
            description,
            model,
            ...(effort ? { effort } : {}),
            startedAt: startedAt + at,
            ...(i < running
              ? { state: "running" as const }
              : { state: "finished" as const, finishedAt: startedAt + at + 9 }),
          }),
        ),
        sideThreads: (thread?.sideThreads ?? []).map(({ id, title, at }) => ({
          id,
          title,
          updatedAt: startedAt + at,
          runningSince: writing.runningSince(id),
        })),
        // As its row says: none once its turn is over.
        terminals: (row?.runningTerminals ? terminalsOf(threadId) : []).map(
          ({ id, name, at, startedBy = threadId }) => ({
            id,
            threadId: startedBy,
            name,
            startedAt: startedAt + at,
          }),
        ),
      });
    },
  };

  function respond(
    demo: ComputerLink,
    { id, method, params }: ClientMessage & { type: "request" },
  ): HostMessage {
    const failed = (code: RpcErrorCode, message: string) =>
      ({ type: "response", id, error: { code, message } }) as const;
    if (!(method in answers)) {
      return failed("unknown_method", "The demo can't do that.");
    }
    try {
      const result = answers[method as RemoteMethod](demo, params as never);
      return result
        ? { type: "response", id, result }
        : failed("not_found", "That isn't in the demo any more.");
    } catch (e) {
      return failed("failed", (e as Error).message);
    }
  }

  /** The agent goes on with its turn. */
  function work(id: string) {
    const live = DEMO_THREADS[id]?.live ?? [];
    let event = 0;
    const timer = setInterval(() => {
      const done = stepsDone.get(id) ?? 0;
      const step = live[done];
      if (!step) return clearInterval(timer);
      tell(`thread:${id}`, step.events[event++]);
      if (event < step.events.length) return;
      event = 0;
      stepsDone.set(id, done + 1);
    }, STEP_MS);
    return () => clearInterval(timer);
  }

  function follow(topic: string, thread: RemoteThread | undefined) {
    topics.get(topic)?.stop();
    // The user's own turns go on by themselves.
    const isScripts = thread && !writing.itemsOf(thread.id);
    const stop =
      isScripts && thread.state === "running" ? work(thread.id) : () => {};
    topics.set(topic, { said: thread, stop });
  }

  const isBoard = (topic: string): topic is `board:${string}` =>
    topic.startsWith("board:");
  const looksOf = (demo: ComputerLink, topic: string) =>
    board.looks(demo, topic.slice("board:".length));

  function unfollow(topic: string) {
    if (isBoard(topic)) boards.delete(topic);
    topics.get(topic)?.stop();
    topics.delete(topic);
  }

  /** The demo with what the user did in it. */
  function all(demo: ComputerLink): ComputerLink {
    const own = actions.rowsOf({
      ...demo,
      threads: writing.rowsOf(demo.threads),
    });
    return {
      ...own,
      threads: own.threads.map((thread) => {
        const branch = thread.isDone ? undefined : git.branchOf(own, thread.id);
        return branch ? { ...thread, branch } : thread;
      }),
      projects: own.projects.map((project) => ({
        ...project,
        threadCount: own.threads.filter((t) => t.projectId === project.id)
          .length,
      })),
    };
  }
  const threadOn = (demo: ComputerLink, topic: string) =>
    demo.threads.find((t) => `thread:${t.id}` === topic);

  return {
    shown: (demo: ComputerLink) => actions.listed(all(demo)),
    /** Whether it's a message for it. Throws when there's no connection. */
    hear: (demo: ComputerLink | undefined, message: ClientMessage): boolean => {
      const { type } = message;
      const isForIt =
        type === "request" || type === "subscribe" || type === "unsubscribe";
      if (!isForIt) return false;
      if (demo?.phase !== "connected") throw new Error("Not connected");
      if (type === "request") say(respond(all(demo), message));
      else if (type === "subscribe") {
        const { topic } = message;
        follow(topic, threadOn(all(demo), topic));
        if (isBoard(topic)) boards.set(topic, looksOf(all(demo), topic));
      } else unfollow(message.topic);
      return true;
    },
    /** The demo's state changed. */
    update: (from: ComputerLink | undefined) => {
      if (!from) {
        writing.forget();
        git.forget();
        actions.forget();
        usage.forget();
        board.forget();
        review.forget();
        drafts.forget();
        preferences.forget();
      }
      if (from?.phase !== "connected") {
        for (const topic of [...topics.keys()]) unfollow(topic);
        return;
      }
      const demo = all(from);
      for (const [topic, said] of [...boards]) {
        const looks = looksOf(demo, topic);
        if (looks === said) continue;
        boards.set(topic, looks);
        tell(topic, { type: "changed" });
      }
      for (const [topic, { said }] of [...topics]) {
        const thread = threadOn(demo, topic);
        if (JSON.stringify(thread) === JSON.stringify(said)) continue;
        follow(topic, thread);
        if (!thread) continue;
        const own = `thread:${thread.id}` as const;
        tell(own, { type: "thread", thread });
        // `writing` tells how the user's own turns end.
        if (writing.itemsOf(thread.id)) continue;
        if (said?.state !== "running" || thread.state === "running") continue;
        if (thread.state === "failed") {
          tell(own, { type: "error", message: "The connection was lost." });
          continue;
        }
        if (thread.state === "rate_limited") {
          tell(own, { type: "rate_limit", rateLimit: usage.limitOf(thread) });
        }
        tell(own, { type: "done" });
      }
      writing.sendQueued(demo);
    },
  };
}
