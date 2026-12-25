// What the user does to the demo's threads themselves: naming, finishing and
// deleting them, and opening side threads. Laid over what the script and
// `demoWriting` have. Made up, as all of the demo.

import {
  promptThreadId,
  type RemoteMethods,
  type RemoteThread,
  type ThreadActionsMethods,
} from "@ai-leash/core/remote";
import { DEMO_THREADS } from "./demoThreads";
import type { DemoWriting } from "./demoWriting";
import type { ComputerLink } from "./hostLink";

/** As `ComposeAnswers`. */
export type ThreadActionsAnswers = {
  [M in keyof ThreadActionsMethods]: (
    demo: ComputerLink,
    params: ThreadActionsMethods[M]["params"],
  ) => ThreadActionsMethods[M]["result"] | null;
};

type DoneParams = RemoteMethods["threads.done"]["params"];
type Related = RemoteMethods["threads.related"]["result"];

/** What finishing one's task would lose, by its thread. */
const UNFINISHED: Record<
  string,
  { uncommitted: string[]; unmergedCommits: string[] }
> = {
  "demo-checkout": {
    uncommitted: [" M src/checkout/photos.tsx"],
    unmergedCommits: ["3f1c2ab Make smaller copies of the photos"],
  },
};

export const terminalsOf = (threadId: string) =>
  DEMO_THREADS[threadId]?.terminals ?? [];
const TERMINALS = new Set(
  Object.keys(DEMO_THREADS).flatMap((id) => terminalsOf(id).map((t) => t.id)),
);

const TITLE_LENGTH = 60;

export function createDemoThreadActions(
  writing: DemoWriting,
  onChange: () => void,
) {
  const titles = new Map<string, string>();
  /** What the user made of it, over what the script says. */
  const done = new Map<string, boolean>();
  /** Sub-agents and side threads too. */
  const deleted = new Set<string>();
  /** Background terminals. */
  const stopped = new Set<string>();
  const opened = new Map<string, { id: string; at: number }[]>();
  const removedProjects = new Set<string>();

  const taskOf = ({ id, taskNumber }: RemoteThread) =>
    taskNumber === null ? null : { taskId: `task-${id}`, taskNumber };

  /** Null: it isn't there. Changes it, if it is. */
  function act(isThere: boolean, change: () => void) {
    if (!isThere) return null;
    change();
    onChange();
    return {};
  }

  const findRow = (demo: ComputerLink, id: string) =>
    demo.threads.find((t) => t.id === id);

  const answers: ThreadActionsAnswers = {
    "thread_actions.rename": (_demo, { threadId, title }) =>
      act(!deleted.has(threadId), () => titles.set(threadId, title)),
    "thread_actions.set_done": (demo, params) => {
      const { threadId, isDone, confirmedTaskId } = params;
      const thread = findRow(demo, threadId);
      if (!thread) return null;
      if (!isDone) return act(true, () => done.set(threadId, false));
      const task = taskOf(thread);
      const loses = UNFINISHED[threadId];
      if (task && loses && confirmedTaskId !== task.taskId) {
        return { needsConfirmation: { ...task, ...loses } };
      }
      return act(true, () => {
        if (task) writing.stop(demo, threadId);
        done.set(threadId, true);
      });
    },
    "thread_actions.delete": (demo, { threadId }) =>
      act(!deleted.has(threadId), () => {
        writing.stop(demo, threadId);
        deleted.add(threadId);
      }),
    "thread_actions.open_side_thread": (demo, { threadId, sideThreadId }) => {
      if (!findRow(demo, threadId)) return null;
      const others = opened.get(threadId) ?? [];
      const known = others.find((side) => side.id === sideThreadId);
      const side = known ?? {
        id: sideThreadId,
        at: Math.floor(Date.now() / 1000),
      };
      if (!known) {
        writing.openSideThread(demo, sideThreadId);
        opened.set(threadId, [side, ...others]);
      }
      return { sideThread: { id: side.id, updatedAt: side.at } };
    },
    "thread_actions.delete_sub_agent": (_demo, { threadId }) =>
      act(!deleted.has(threadId), () => deleted.add(threadId)),
    "thread_actions.stop_terminal": (_demo, { terminalId }) =>
      act(TERMINALS.has(terminalId), () => stopped.add(terminalId)),
  };

  /** As a computer does: from the first thing that was written. */
  function titleOf(id: string): string | undefined {
    const named = titles.get(id);
    if (named) return named;
    const first = writing.itemsOf(id)?.find((item) => item.type === "user");
    return first?.type === "user"
      ? first.text.split("\n")[0].slice(0, TITLE_LENGTH)
      : undefined;
  }

  return {
    answers,
    /** With every thread in it. */
    removeProject: (demo: ComputerLink, projectId: string) => {
      for (const thread of demo.threads) {
        if (thread.projectId !== projectId) continue;
        answers["thread_actions.delete"](demo, { threadId: thread.id });
      }
      removedProjects.add(projectId);
      onChange();
    },
    /** What a computer says by itself: how many are done, and of those only the
     * ones that run. `demo` has them all, as `rowsOf` gives it. */
    listed: (demo: ComputerLink): ComputerLink => {
      const all = demo.threads.filter((t) => t.isDone);
      return {
        ...demo,
        threads: demo.threads.filter((t) => !t.isDone || t.state === "running"),
        done: demo.done && {
          count: all.length,
          taskCount: all.filter((t) => t.taskNumber !== null).length,
          version: JSON.stringify(all),
        },
      };
    },
    donePage: (
      demo: ComputerLink,
      { before, limit = 100, query = "", withoutTasks }: DoneParams,
    ): RemoteMethods["threads.done"]["result"] => {
      const words = query.toLowerCase().split(/\s+/);
      const all = demo.threads
        .filter((t) => t.isDone && !(withoutTasks && t.taskNumber !== null))
        .filter(({ title, projectName, taskNumber }) => {
          const text = `${title} ${projectName} task ${taskNumber}`;
          return words.every((word) => text.toLowerCase().includes(word));
        })
        .sort((a, b) => b.updatedAt - a.updatedAt);
      const from = before ? all.findIndex((t) => t.id === before.id) + 1 : 0;
      const threads = all.slice(from, from + limit);
      const last = threads.at(-1);
      const hasMore = from + limit < all.length;
      return {
        threads,
        ...(last && hasMore
          ? { before: { updatedAt: last.updatedAt, id: last.id } }
          : {}),
      };
    },
    rowsOf: (demo: ComputerLink): ComputerLink => ({
      ...demo,
      projects: demo.projects.filter(({ id }) => !removedProjects.has(id)),
      threads: demo.threads.flatMap(({ isDone, ...thread }) => {
        const { id } = thread;
        if (deleted.has(id)) return [];
        const row = { ...thread, title: titles.get(id) ?? thread.title };
        if (row.runningTerminals) {
          row.runningTerminals -= terminalsOf(id).filter((t) =>
            stopped.has(t.id),
          ).length;
        }
        return (done.get(id) ?? isDone)
          ? [{ ...row, isDone: true as const }]
          : [row];
      }),
      prompts: demo.prompts.filter((p) => !deleted.has(promptThreadId(p))),
    }),
    /** With those the script has, and without those that were deleted. */
    relatedOf: (
      threadId: string,
      { subAgents, sideThreads, terminals }: Related,
    ): Related => ({
      subAgents: subAgents.filter(({ id }) => !deleted.has(id)),
      sideThreads: [
        ...(opened.get(threadId) ?? []).flatMap(({ id, at }) => {
          const title = titleOf(id);
          // Nothing was written in it yet.
          if (!title) return [];
          const runningSince = writing.runningSince(id);
          return [{ id, title, updatedAt: at, runningSince }];
        }),
        ...sideThreads.map((side) => ({
          ...side,
          title: titles.get(side.id) ?? side.title,
        })),
      ].filter(({ id }) => !deleted.has(id)),
      terminals: terminals.filter(({ id }) => !stopped.has(id)),
    }),
    /** The demo is gone. */
    forget: () => {
      for (const kept of [
        titles,
        done,
        deleted,
        stopped,
        opened,
        removedProjects,
      ]) {
        kept.clear();
      }
    },
  };
}
