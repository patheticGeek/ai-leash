// The demo's computer as it is now: the threads its script told of
// (`demo-host.json`, by the link's state) with what's in them (`demoThreads`),
// and what an agent does there while one looks.

import {
  messageEvents,
  type ScriptEvent,
  type SentItem,
  scriptEvents,
} from "@ai-leash/core/demo";
import { promptThreadId, pushedLists } from "@ai-leash/core/remote";
import {
  applyThreadEvents,
  EMPTY_THREAD_STATE,
  isTurnRunning,
  type ThreadState,
} from "@ai-leash/core/transcript";
import type {
  ContextUsage,
  Project,
  RateLimit,
  SubAgent,
  Thread,
  ThreadEvent,
  ThreadItem,
} from "@ai-leash/core/types";
import { DEMO_THREADS, DONE_THREADS, replyStep } from "./demoThreads";
import type { ComputerLink } from "./hostLink";

/** Between two things an agent does. */
export const STEP_MS = 700;
/** As in the script's `usage_limit`. */
export const LIMIT_SECONDS = 7200;
const LIMIT = "You've hit your 5-hour limit";
const TITLE_LENGTH = 60;
const TOKENS_PER_ITEM = 2600;

/** How much of its model's context a thread takes up. */
const usageOf = (items: readonly unknown[]): ContextUsage | undefined =>
  items.length === 0
    ? undefined
    : {
        promptTokens: items.length * TOKENS_PER_ITEM,
        completionTokens: 0,
        contextLength: 200_000,
      };

export type DemoDesk = ReturnType<typeof createDemoDesk>;

/** `tell`: something happened in a thread; without events, it's another from
 * its start.
 *
 * What the user does goes over what the script says (`change`). A thread they
 * write in is theirs from then on (`takeOver`): what the script has yet to say
 * of it is left out. */
export function createDemoDesk(
  computer: () => ComputerLink | undefined,
  tell: (threadId: string, events?: ThreadEvent[]) => void,
) {
  const startedAt = Math.floor(Date.now() / 1000);
  const transcripts = new Map<string, ThreadState>();
  /** How much of its `live` was done. */
  const played = new Map<string, number>();
  /** What the user changed of a thread's row. */
  const changed = new Map<string, Partial<Thread>>();
  const taken = new Set<string>();
  /** The threads the user started. */
  let started: Thread[] = [];
  /** What the user deleted, sub-agents too. */
  const removedProjects = new Set<string>();
  let branchOfThread = (_thread: Thread): string | undefined => undefined;
  const removed = new Set<string>();
  /** What the user said about a thread's usage limit, the one of that time. */
  const answered = new Map<string, { at: number; resumes: boolean }>();
  /** What stops the agents of the threads that are looked at. */
  const working = new Map<string, () => void>();

  function threads(): Thread[] {
    const demo = computer();
    if (!demo) return [];
    const waiting = new Map(
      demo.prompts.map((p) => [promptThreadId(p), p.kind]),
    );
    const listed = pushedLists(demo).threads.map((thread) => {
      const waitingFor = waiting.get(thread.id);
      const { needsCleanup } = DEMO_THREADS[thread.id] ?? {};
      return {
        ...thread,
        ...(waitingFor ? { waitingFor } : {}),
        ...(needsCleanup ? { needsCleanup } : {}),
      };
    });
    const sideThreads = listed.flatMap(({ id, projectId }) =>
      (DEMO_THREADS[id]?.sideThreads ?? []).map(
        ({ id: sideId, title, at }): Thread => ({
          id: sideId,
          title,
          projectId,
          mainThreadId: id,
          state: "idle",
          updatedAt: startedAt + at,
          lastReplyAt: startedAt + at,
        }),
      ),
    );
    const done = DONE_THREADS.map(
      ({ at, ...thread }): Thread => ({
        ...thread,
        isDone: true,
        state: "finished",
        updatedAt: startedAt + at,
        lastReplyAt: startedAt + at,
      }),
    );
    return [...started, ...listed, ...sideThreads, ...done]
      .filter((t) => !removed.has(t.id) && !removed.has(t.mainThreadId ?? ""))
      .map((thread) => ({ ...thread, ...changed.get(thread.id) }))
      .map((thread) => {
        const branch = thread.isDone
          ? undefined
          : (branchOfThread(thread) ?? thread.branch);
        return branch ? { ...thread, branch } : thread;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  function projects(): Project[] {
    const all = threads();
    return (computer()?.projects ?? [])
      .filter(({ id }) => !removedProjects.has(id))
      .map((project) => ({
        ...project,
        rootPath: `/home/demo/code/${project.name}`,
        // The script has no room for one.
        ...(project.id === "demo-studio"
          ? { iconPath: "public/favicon.svg" }
          : {}),
        threadCount: all.filter(
          (t) => t.projectId === project.id && !t.mainThreadId,
        ).length,
      }));
  }

  const threadOf = (id: string) => threads().find((t) => t.id === id);

  function subAgentsOf(ownerThreadId: string): SubAgent[] {
    const running = threadOf(ownerThreadId)?.runningSubAgents ?? 0;
    const all = DEMO_THREADS[ownerThreadId]?.subAgents ?? [];
    return all
      .map(({ id, description, at, model, effort }, i) => ({
        id,
        ownerThreadId,
        description,
        model,
        ...(effort ? { effort } : {}),
        startedAt: startedAt + at,
        ...(i < running
          ? { state: "running" as const }
          : { state: "finished" as const, finishedAt: startedAt + at + 9 }),
      }))
      .filter((s) => !removed.has(s.id));
  }

  const subAgentOf = (id: string) =>
    threads()
      .flatMap((t) => subAgentsOf(t.id))
      .find((s) => s.id === id);

  function open(id: string): ThreadState | undefined {
    const row = threadOf(id);
    const subAgent = row ? undefined : subAgentOf(id);
    if (!row && !subAgent) return undefined;
    const items = (DEMO_THREADS[id]?.items ?? []).map(
      (item, i): ThreadItem => ({
        ...item,
        // As the script's own go on.
        id: { messageId: 2 * (i + 1), part: 0 },
        at: startedAt + item.at,
      }),
    );
    const runningSince =
      subAgent?.state === "running" ? subAgent.startedAt : row?.runningSince;
    const events: ThreadEvent[] = [
      ...items.map((item) => ({ type: "item" as const, item })),
      { type: "info", info: { runningSince, usage: usageOf(items) } },
    ];
    return applyThreadEvents(EMPTY_THREAD_STATE, events) ?? undefined;
  }

  function transcriptOf(id: string): ThreadState | undefined {
    const known = transcripts.get(id);
    if (known) return known;
    const opened = open(id);
    if (opened) transcripts.set(id, opened);
    follow(id);
    return transcripts.get(id);
  }

  function add(id: string, eventsFor: (state: ThreadState) => ThreadEvent[]) {
    const state = transcripts.get(id);
    if (!state) return;
    const events = eventsFor(state);
    transcripts.set(id, applyThreadEvents(state, events) ?? state);
    tell(id, events);
  }

  function play(id: string, ...script: ScriptEvent[]) {
    for (const event of script) {
      add(id, (state) => scriptEvents(state, event, Date.now()));
      const usage = usageOf(transcripts.get(id)?.items ?? []);
      if (event.type === "done" && usage) {
        play(id, { type: "usage", payload: usage });
      }
    }
  }

  /** What's left of its turn. */
  const leftOf = (id: string) =>
    (DEMO_THREADS[id]?.live ?? []).slice(played.get(id) ?? 0);

  /** The usage limit it waits on. */
  function limitOf({ id, state, updatedAt }: Thread): RateLimit | undefined {
    if (state !== "rate_limited") return undefined;
    const answer = answered.get(id);
    const isAnswered = answer?.at === updatedAt;
    if (isAnswered && !answer.resumes) return undefined;
    const limit = { message: LIMIT, resetsAt: updatedAt + LIMIT_SECONDS };
    return isAnswered ? { ...limit, isAutoResuming: true } : limit;
  }

  /** Has a thread be as its row says by now. */
  function follow(id: string) {
    if (taken.has(id)) return;
    const row = threadOf(id);
    const state = transcripts.get(id);
    if (!row || !state) return;
    const isRunning = isTurnRunning(state);
    if (row.state === "running" && !isRunning) {
      // The demo began anew.
      transcripts.delete(id);
      played.delete(id);
      tell(id);
      return;
    }
    const limit = limitOf(row);
    if (JSON.stringify(limit) !== JSON.stringify(state.info.rateLimit)) {
      play(id, { type: "rate_limit", payload: limit ?? null });
    }
    if (!isRunning || row.state === "running") return;
    if (row.state === "failed") {
      play(id, { type: "error", payload: "The connection was lost." });
      return;
    }
    const closing = DEMO_THREADS[id]?.closing;
    if (row.state === "finished" && closing) {
      play(id, ...leftOf(id), ...replyStep(closing));
    }
    play(id, { type: "done", payload: null });
  }

  /** Its agent goes on with its turn until what this returns is called. */
  function watch(id: string) {
    working.get(id)?.();
    const timer = setInterval(() => {
      const [next] = taken.has(id) ? [] : leftOf(id);
      const state = transcripts.get(id);
      if (!next || !state || !isTurnRunning(state)) return;
      played.set(id, (played.get(id) ?? 0) + 1);
      play(id, next);
    }, STEP_MS);
    const stop = () => {
      clearInterval(timer);
      if (working.get(id) === stop) working.delete(id);
    };
    working.set(id, stop);
    return stop;
  }

  function change(id: string, changes: Partial<Thread>) {
    changed.set(id, { ...changed.get(id), ...changes });
  }

  return {
    projects,
    removeProject(id: string) {
      removedProjects.add(id);
    },
    /** What each thread's checkout is on, as git says. */
    nameBranches(of: (thread: Thread) => string | undefined) {
      branchOfThread = of;
    },
    /** When the script says something was: `at` seconds from the start. */
    timeAt: (at: number) => startedAt + at,
    threads,
    threadOf,
    subAgentsOf,
    subAgentOf,
    transcriptOf,
    watch,
    play,
    /** The user's, which starts a turn. */
    addMessage(id: string, message: SentItem) {
      add(id, (state) => messageEvents(state, message, Date.now()));
      // A side thread is named by what's asked in it first.
      const row = threadOf(id);
      const [line] = message.text.trim().split("\n");
      if (row && !row.title && line) {
        change(id, { title: line.slice(0, TITLE_LENGTH) });
      }
    },
    addThread(thread: Thread) {
      started = [thread, ...started];
    },
    change,
    limitOf,
    /** The user has it go on when its usage limit resets, or not. */
    answerLimit({ id, updatedAt }: Thread, resumes: boolean) {
      answered.set(id, { at: updatedAt, resumes });
      follow(id);
    },
    /** A thread, with its side threads, or a sub-agent. */
    remove(id: string) {
      removed.add(id);
      transcripts.delete(id);
    },
    /** What's in it by now. Undefined: there's no such thread. */
    takeOver(id: string): ThreadState | undefined {
      const state = transcriptOf(id);
      if (state) taken.add(id);
      return state;
    },
    /** Something else is in it now. */
    replace(id: string, state: ThreadState) {
      transcripts.set(id, state);
      tell(id);
    },
    /** The script said something. */
    sync() {
      for (const id of [...transcripts.keys()]) follow(id);
    },
    /** The demo is gone. */
    forget() {
      for (const stop of [...working.values()]) stop();
      transcripts.clear();
      played.clear();
      changed.clear();
      taken.clear();
      removed.clear();
      removedProjects.clear();
      answered.clear();
      started = [];
    },
  };
}
