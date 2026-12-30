// The demo's boards: some tasks of the script's threads and some to start, and
// what the user makes of them. A started one gets a thread as any the user
// starts (`demoWriting`). Made up, as all of the demo.

import type {
  Board,
  BoardEpic,
  BoardTask,
  FinishConfirmation,
  LinkedThread,
  TaskStatus,
  ThreadPick,
} from "@ai-leash/core/types";
import type { DemoDesk } from "./demoDesk";
import { type DemoMethods, type DemoPart, notFound } from "./demoPart";
import { lossOf } from "./demoThreadActions";

type DemoTask = BoardTask & {
  projectId: string;
  /** Of its thread's worktree. */
  branch?: string;
};

type DemoEpic = BoardEpic & { projectId: string };

const DAY = 86_400;
const COLOURS = ["#f97316", "#a855f7", "#22c55e", "#3b82f6"];
const PICK: ThreadPick = { agent: "claude", model: "opus" };

type Seed = Pick<DemoTask, "number" | "title" | "status"> &
  Partial<DemoTask> & {
    /** For how many days nobody has touched it. */
    idleDays?: number;
  };

/** What the script's threads work on besides the task they were started for. */
const LINKS: [threadId: string, taskId: string][] = [["demo-checkout", "17"]];

const STUDIO: Seed[] = [
  {
    number: 12,
    title: "Speed up the checkout page",
    status: "in_progress",
    priority: "high",
    size: "m",
    epicId: "demo-epic-speed",
    threadId: "demo-checkout",
    branch: "task/12-speed-up-checkout",
    description:
      "The checkout takes **four seconds** to show its photos.\n\n- Make smaller copies of them at build time\n- Keep the layout still while they load",
  },
  {
    number: 9,
    title: "Fix the flaky upload test",
    status: "review",
    size: "s",
    threadId: "demo-tests",
    branch: "task/9-flaky-upload-test",
    description: "`upload.test.ts` fails about once in ten runs.",
    label: "WEB-482",
    issueUrl: "https://tracker.example.com/WEB-482",
    pullRequestUrl: "https://git.example.com/studio/pull/57",
  },
  {
    number: 7,
    title: "Add a dark theme",
    status: "done",
    size: "l",
    threadId: "demo-dark",
    description: "Follow the system's setting.",
  },
  {
    number: 14,
    title: "Let people sign in with a passkey",
    status: "todo",
    priority: "high",
    size: "l",
    epicId: "demo-epic-sign-in",
    description:
      "Offer it next to the password.\n\n- [ ] Register one in the settings\n- [ ] Sign in with it",
  },
  {
    number: 15,
    title: "Serve the photos as AVIF",
    status: "todo",
    idleDays: 12,
    size: "s",
    epicId: "demo-epic-speed",
  },
  {
    number: 17,
    title: "Keep the layout still while photos load",
    status: "review",
    size: "s",
    epicId: "demo-epic-speed",
  },
  {
    number: 16,
    title: "Gift cards",
    status: "backlog",
    idleDays: 34,
    priority: "low",
    description: "An idea so far.",
  },
];

const BLOG: Seed[] = [
  {
    number: 1,
    title: "Show when a post was last changed",
    status: "todo",
    priority: "low",
    size: "xs",
  },
];

const EPICS: DemoEpic[] = [
  { id: "demo-epic-speed", title: "Performance", color: "#3b82f6" },
  { id: "demo-epic-sign-in", title: "Sign-in", color: "#a855f7" },
].map((epic) => ({ ...epic, projectId: "demo-studio" }));

const now = () => Math.floor(Date.now() / 1000);

/** What's left out stays, and `null` takes what's there away. */
function patched<T extends object>(
  to: T,
  changes: { [name: string]: unknown },
): T {
  const given = Object.entries(changes)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => [name, value ?? undefined]);
  return { ...to, ...Object.fromEntries(given) };
}

const branchOf = ({ number, title }: DemoTask) =>
  `task/${number}-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

/** `write`: what's done in a thread that's there, and to it. */
export function boards(desk: DemoDesk, write: DemoMethods): DemoPart {
  let tasks: DemoTask[] = [];
  let epics: DemoEpic[] = [];
  let ids = 0;
  let links = LINKS;

  const worktreeOf = (branch: string, number: number) => ({
    worktreePath: `/home/demo/code/studio.worktrees/task-${number}`,
    branch,
  });

  /** As their threads would have it by now. */
  function dress() {
    for (const { threadId, number, branch } of tasks) {
      if (!threadId || !branch) continue;
      desk.change(threadId, { pick: PICK, ...worktreeOf(branch, number) });
    }
  }

  /** What each thread works on, as its row says it. */
  function dressLinked() {
    for (const { id: threadId } of desk.threads()) {
      const linked = links
        .filter(([id]) => id === threadId)
        .map(([, id]) => id);
      const linkedTasks = tasks
        .filter((t) => t.threadId === threadId || linked.includes(t.id))
        .map(({ id, number, label, title }) => ({ id, number, label, title }));
      const was = desk.threadOf(threadId)?.linkedTasks ?? [];
      if (JSON.stringify(was) === JSON.stringify(linkedTasks)) continue;
      desk.change(threadId, {
        linkedTasks: linkedTasks.length > 0 ? linkedTasks : undefined,
      });
    }
  }

  function begin() {
    links = LINKS;
    const seed = (projectId: string, seeds: Seed[]) =>
      seeds.map(
        ({ idleDays = 0, ...task }): DemoTask => ({
          // Which is all a thread of the script says of its task.
          id: `${task.number}`,
          projectId,
          priority: "medium",
          createdAt: now() - (9 + idleDays) * DAY,
          updatedAt: now() - idleDays * DAY,
          ...(task.threadId ? { startedAt: now() - 4 * DAY } : {}),
          ...(task.status === "done" ? { completedAt: now() - 3 * DAY } : {}),
          ...task,
        }),
      );
    // The blog's one is apart from the studio's own numbers.
    tasks = [
      ...seed("demo-studio", STUDIO),
      ...seed("demo-blog", BLOG).map((t) => ({ ...t, id: "blog-1" })),
    ];
    epics = EPICS;
    dress();
    dressLinked();
  }
  begin();

  function find(id: string): DemoTask {
    const task = tasks.find((t) => t.id === id);
    if (!task) throw notFound("That task is gone.");
    return task;
  }

  function projectOf(id: string) {
    const project = desk.projects().find((p) => p.id === id);
    if (!project) throw notFound("That project is gone.");
    return project;
  }

  /** All that work on it, as the computer has them. */
  const threadsOf = (task: DemoTask): LinkedThread[] => {
    const linked = links.filter(([, id]) => id === task.id).reverse();
    const ids = [...linked.map(([id]) => id), ...[task.threadId ?? []].flat()];
    return ids
      .flatMap((id) => desk.threadOf(id) ?? [])
      .map(({ id, title, isDone }) => ({ id, title, isDone }))
      .sort((a, b) => Number(!!a.isDone) - Number(!!b.isDone));
  };

  /** Finishing its thread finishes a task too. */
  const statusOf = ({ threadId, status }: DemoTask): TaskStatus =>
    threadId && desk.threadOf(threadId)?.isDone ? "done" : status;

  const whole = (task: DemoTask): BoardTask => {
    const { projectId: _p, branch: _b, ...kept } = task;
    const status = statusOf(task);
    const threads = threadsOf(task);
    const [first] = threads;
    const isShown = first && (!first.isDone || status === "done");
    return {
      ...kept,
      status,
      threads: threads.length > 0 ? threads : undefined,
      threadId: isShown ? first.id : undefined,
    };
  };

  function boardOf(projectId: string): Board {
    projectOf(projectId);
    const cards = tasks
      .filter((t) => t.projectId === projectId)
      .map((task) => {
        const { description: _d, pick: _a, ...card } = whole(task);
        return card;
      });
    return {
      tasks: cards,
      epics: epics
        .filter((e) => e.projectId === projectId)
        .map(({ projectId: _, ...epic }) => {
          const own = cards.filter((t) => t.epicId === epic.id);
          const done = own.filter((t) => t.status === "done");
          const dropped = done.filter((t) => t.isDropped);
          return {
            ...epic,
            openCount: own.length - done.length,
            doneCount: done.length - dropped.length,
            droppedCount: dropped.length,
            ...(own.length > 0
              ? { lastChangeAt: Math.max(...own.map((t) => t.updatedAt)) }
              : {}),
          };
        }),
      doneCount: cards.filter((t) => t.status === "done").length,
      // The blog doesn't use git.
      ...(projectId === "demo-studio" ? {} : { isSharedCheckout: true }),
    };
  }

  const summaries = () =>
    desk.projects().flatMap(({ id }) => {
      const statuses = tasks.filter((t) => t.projectId === id).map(statusOf);
      if (statuses.length === 0) return [];
      const count = (status: TaskStatus) =>
        statuses.filter((s) => s === status).length;
      return [
        {
          projectId: id,
          backlog: count("backlog"),
          todo: count("todo"),
          inProgress: count("in_progress"),
          review: count("review"),
          done: count("done"),
        },
      ];
    });

  function change(id: string, changes: Partial<DemoTask>) {
    find(id);
    tasks = tasks.map((t) =>
      t.id === id ? { ...t, ...changes, updatedAt: now() } : t,
    );
  }

  /** What finishing it would lose. */
  function lossOfTask({ threadId }: DemoTask): FinishConfirmation | null {
    const thread = threadId && desk.threadOf(threadId);
    return thread ? lossOf(thread) : null;
  }

  function finish(task: DemoTask, isDropped = false) {
    const { id, threadId } = task;
    if (threadId && desk.threadOf(threadId)) {
      const isDone = { threadId, isDone: true, confirmedTaskId: id };
      write["threads.set_done"]?.(isDone);
    }
    change(id, {
      status: "done",
      completedAt: now(),
      isDropped: isDropped || undefined,
    });
  }

  return {
    methods: {
      "board.task": ({ taskId }) => ({ task: whole(find(taskId)) }),
      "board.find_task": ({ handle }) => {
        const task = tasks.find((t) => t.id.slice(0, 8) === handle);
        return task ? { task: whole(task), projectId: task.projectId } : {};
      },
      "board.create_task": ({ taskId, projectId, title, ...fields }) => {
        projectOf(projectId);
        const made = tasks.find((t) => t.id === taskId);
        if (made) return { task: whole(made) };
        const number = Math.max(0, ...tasks.map((t) => t.number)) + 1;
        const task: DemoTask = patched(
          {
            id: taskId ?? `${number}`,
            projectId,
            number,
            title,
            status: "todo",
            priority: "medium",
            createdAt: now(),
            updatedAt: now(),
          },
          fields,
        );
        tasks = [...tasks, task];
        return { task: whole(task) };
      },
      "board.update_task": ({ taskId, beforeTaskId, ...fields }) => {
        const task = find(taskId);
        const isMoved =
          beforeTaskId !== undefined ||
          (fields.status !== undefined && fields.status !== task.status);
        tasks = tasks.map((t) =>
          t === task ? patched(t, { ...fields, updatedAt: now() }) : t,
        );
        if (!isMoved) return {};
        const moved = find(taskId);
        const others = tasks.filter((t) => t !== moved);
        const at = others.findIndex((t) => t.id === beforeTaskId);
        tasks = others.toSpliced(at < 0 ? others.length : at, 0, moved);
        return {};
      },
      "board.delete_task": ({ taskId }) => {
        find(taskId);
        tasks = tasks.filter((t) => t.id !== taskId);
        dressLinked();
        return {};
      },
      "board.start_task": ({ taskId, pick }) => {
        const task = find(taskId);
        const project = projectOf(task.projectId);
        const known = task.threadId && desk.threadOf(task.threadId);
        if (known) return { thread: known };
        const threadId = `demo-task-thread-${++ids}`;
        const { number, title, description } = task;
        const used = pick?.agent ? pick : { ...task.pick, ...pick };
        const isShared = project.id !== "demo-studio";
        change(taskId, {
          threadId,
          status: "in_progress",
          startedAt: now(),
          pick: used,
          ...(isShared ? {} : { branch: branchOf(task) }),
        });
        const thread = {
          id: threadId,
          title,
          projectId: project.id,
          taskId,
          taskNumber: number,
          pick: used,
          ...(isShared ? {} : worktreeOf(branchOf(task), number)),
          state: "idle" as const,
          updatedAt: now(),
        };
        desk.addThread(thread);
        dressLinked();
        const text = [`Work on Task ${number}: ${title}`, description]
          .filter(Boolean)
          .join("\n\n");
        write["threads.send"]?.({ threadId, clientId: "", text });
        return { thread: desk.threadOf(threadId) ?? thread };
      },
      "board.finish_task": ({ taskId, confirmedTaskId, isDropped }) => {
        const task = find(taskId);
        const confirmation = lossOfTask(task);
        if (confirmation && confirmedTaskId !== taskId) {
          return { outcome: "needs_confirmation", confirmation };
        }
        finish(task, isDropped);
        return { outcome: "changed" };
      },
      "board.check_finish": ({ taskIds }) => ({
        confirmations: taskIds.flatMap((id) => lossOfTask(find(id)) ?? []),
      }),
      "board.finish_tasks": ({ taskIds, confirmedTaskIds = [] }) => {
        const confirmations: FinishConfirmation[] = [];
        for (const id of taskIds) {
          const task = find(id);
          const loss = lossOfTask(task);
          if (loss && !confirmedTaskIds.includes(id)) confirmations.push(loss);
          else finish(task);
        }
        return { confirmations };
      },
      "threads.link_tasks": ({ threadId, link = [], unlink = [] }) => {
        links = [
          ...links.filter(
            ([id, taskId]) => id !== threadId || !unlink.includes(taskId),
          ),
          ...link.map((taskId): [string, string] => [threadId, taskId]),
        ];
        dressLinked();
        return {};
      },
      "board.create_epic": ({ projectId, title, color }) => {
        projectOf(projectId);
        const epic = {
          id: `demo-epic-${++ids}`,
          title,
          color: color ?? COLOURS[epics.length % COLOURS.length],
        };
        epics = [...epics, { ...epic, projectId }];
        return { epic };
      },
      "board.update_epic": ({ epicId, ...fields }) => {
        if (!epics.some((e) => e.id === epicId)) {
          throw notFound("That epic is gone.");
        }
        epics = epics.map((e) => (e.id === epicId ? patched(e, fields) : e));
        return {};
      },
      "board.delete_epic": ({ epicId }) => {
        epics = epics.filter((e) => e.id !== epicId);
        tasks = tasks.map((t) =>
          t.epicId === epicId ? { ...t, epicId: undefined } : t,
        );
        return {};
      },
      "board.open_thread": ({ projectId }) => {
        projectOf(projectId);
        const known = desk
          .threads()
          .find((t) => t.isBoard && t.projectId === projectId);
        if (known) return { thread: known };
        const thread = {
          id: `${projectId}-thread`,
          projectId,
          isBoard: true,
          state: "idle" as const,
          updatedAt: now(),
        };
        desk.addThread(thread);
        return { thread };
      },
    },
    topics: {
      // How many tasks each project that has any has, by column.
      boards: {
        state: () => ({ boards: summaries() }),
        changes: ({ boards }) => [{ type: "changed", boards }],
      },
      board: {
        state: ({ projectId }) => boardOf(projectId),
        changes: (board) => [{ type: "changed", board }],
      },
    },
    forget: begin,
  };
}
