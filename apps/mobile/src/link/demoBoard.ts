// The demo's boards: some tasks of the script's threads and some to start, and
// what the user makes of them. A started one gets a thread as any the user
// starts (`demoWriting`). Made up, as all of the demo.

import type {
  BoardMethods,
  FinishConfirmation,
  RemoteEpic,
  RemoteTask,
  RemoteTaskAgent,
  RemoteTaskThread,
  RemoteThread,
} from "@ai-leash/core/remote";
import { demoOptions } from "./demoAgents";
import type { DemoWriting } from "./demoWriting";
import type { ComputerLink } from "./hostLink";

/** As `ComposeAnswers`. */
export type BoardAnswers = {
  [M in keyof BoardMethods]: (
    demo: ComputerLink,
    params: BoardMethods[M]["params"],
  ) => BoardMethods[M]["result"] | null;
};

interface DemoTask extends RemoteTask {
  projectId: string;
  description: string;
  agent: RemoteTaskAgent;
}

type DemoEpic = RemoteEpic & { projectId: string };

const DAY = 86_400;
const COLOURS = ["#f97316", "#a855f7", "#22c55e", "#3b82f6"];

type Seed = Pick<DemoTask, "number" | "title" | "status" | "description"> &
  Partial<DemoTask>;

const STUDIO: Seed[] = [
  {
    number: 12,
    title: "Speed up the checkout page",
    status: "in_progress",
    priority: "high",
    size: "m",
    epicId: "demo-epic-speed",
    threadId: "demo-checkout",
    description:
      "The checkout takes **four seconds** to show its photos.\n\n- Make smaller copies of them at build time\n- Keep the layout still while they load",
  },
  {
    number: 9,
    title: "Fix the flaky upload test",
    status: "review",
    size: "s",
    threadId: "demo-tests",
    description: "`upload.test.ts` fails about once in ten runs.",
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
    size: "s",
    epicId: "demo-epic-speed",
    description: "",
  },
  {
    number: 16,
    title: "Gift cards",
    status: "backlog",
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
    description: "",
  },
];

export function createDemoBoard({
  writing,
  finishThread,
  removeProject,
  onChange,
}: {
  writing: DemoWriting;
  /** Marks a task's thread as done, or says what that would lose. */
  finishThread: (
    demo: ComputerLink,
    threadId: string,
    isConfirmed: boolean,
  ) => { needsConfirmation?: FinishConfirmation } | null;
  /** All but its board. */
  removeProject: (demo: ComputerLink, projectId: string) => void;
  onChange: () => void;
}) {
  let tasks: DemoTask[] = [];
  let epics: DemoEpic[] = [];
  let ids = 0;
  const now = () => Math.floor(Date.now() / 1000);

  function begin() {
    const seed = (projectId: string, seeds: Seed[]) =>
      seeds.map((task) => ({
        id: task.threadId
          ? `task-${task.threadId}`
          : `${projectId}-${task.number}`,
        projectId,
        priority: "medium" as const,
        createdAt: now() - 9 * DAY,
        updatedAt: now() - DAY,
        ...(task.threadId ? { startedAt: now() - 4 * DAY } : {}),
        ...(task.status === "done" ? { completedAt: now() - 3 * DAY } : {}),
        agent: {},
        ...task,
      }));
    tasks = [...seed("demo-studio", STUDIO), ...seed("demo-blog", BLOG)];
    epics = [
      { id: "demo-epic-speed", title: "Performance", color: "#3b82f6" },
      { id: "demo-epic-sign-in", title: "Sign-in", color: "#a855f7" },
    ].map((epic) => ({ ...epic, projectId: "demo-studio" }));
  }
  begin();

  /** Finishing its thread finishes a task too. */
  const isFinished = (demo: ComputerLink, { threadId, status }: DemoTask) =>
    status !== "done" &&
    demo.threads.some((t) => t.id === threadId && t.isDone === true);
  const shown = (demo: ComputerLink, task: DemoTask): DemoTask =>
    isFinished(demo, task) ? { ...task, status: "done" } : task;
  const cardOf = (demo: ComputerLink, task: DemoTask): RemoteTask => {
    const {
      projectId: _p,
      description: _d,
      agent: _a,
      ...card
    } = shown(demo, task);
    return card;
  };

  const find = (id: string) => tasks.find((t) => t.id === id);

  /** Null: it isn't there. */
  function change(id: string, changes: Partial<DemoTask>) {
    if (!find(id)) return null;
    tasks = tasks.map((t) =>
      t.id === id ? { ...t, ...changes, updatedAt: now() } : t,
    );
    onChange();
    return {};
  }

  /** What's left out, or `null`, goes. */
  const without = <T extends object>(from: T): Partial<T> =>
    Object.fromEntries(
      Object.entries(from).filter(([, value]) => value !== undefined),
    ) as Partial<T>;

  function threadOf(
    demo: ComputerLink,
    task: DemoTask,
  ): RemoteTaskThread | undefined {
    const { threadId, number, projectId } = task;
    if (!threadId || !demo.threads.some((t) => t.id === threadId)) return;
    const { agent, modelName, effort, mode, permission } =
      writing.answers["compose.options"](demo, { threadId }) ??
      demoOptions(task.agent);
    const nameOf = (choices: typeof mode) =>
      choices?.options.find((o) => o.value === choices.value)?.name;
    return {
      agent,
      model: modelName,
      effort: nameOf(effort),
      mode: nameOf(mode),
      permission,
      ...(projectId === "demo-studio"
        ? {
            worktree: `task-${number}`,
            checkoutPath: `/home/demo/code/studio.worktrees/task-${number}`,
            branch: branchOf(task),
          }
        : { checkoutPath: "/home/demo/code/blog" }),
    };
  }

  const branchOf = ({ number, title }: DemoTask) =>
    `task/${number}-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

  const answers: BoardAnswers = {
    "board.get": (demo, { projectId }) => {
      if (!demo.projects.some((p) => p.id === projectId)) return null;
      const own = tasks.filter((t) => t.projectId === projectId);
      const cards = own.map((task) => cardOf(demo, task));
      return {
        tasks: cards,
        epics: epics
          .filter((e) => e.projectId === projectId)
          .map(({ projectId: _, ...epic }) => epic),
        doneCount: cards.filter((t) => t.status === "done").length,
        // The blog doesn't use git.
        ...(projectId === "demo-studio" ? {} : { isSharedCheckout: true }),
      };
    },
    "board.summaries": (demo) => ({
      boards: demo.projects.map(({ id: projectId }) => {
        const of = (status: RemoteTask["status"]) =>
          tasks.filter(
            (t) =>
              t.projectId === projectId && shown(demo, t).status === status,
          ).length;
        return {
          projectId,
          backlog: of("backlog"),
          todo: of("todo"),
          inProgress: of("in_progress"),
          review: of("review"),
          done: of("done"),
        };
      }),
    }),
    "board.task": (demo, { taskId }) => {
      const task = find(taskId);
      if (!task) return null;
      const thread = threadOf(demo, task);
      return {
        task: cardOf(demo, task),
        description: task.description,
        agent: task.agent,
        ...(thread ? { thread } : {}),
      };
    },
    "board.options": (_demo, { agent }) => demoOptions(agent),
    "board.open_thread": (demo, { projectId }) => {
      const project = demo.projects.find((p) => p.id === projectId);
      if (!project) return null;
      const known = demo.threads.find(
        (t) => t.isBoard && t.projectId === projectId,
      );
      if (known) return { threadId: known.id };
      const threadId = `${projectId}-thread`;
      writing.createEmpty(demo, {
        ...emptyRow(threadId, project),
        title: null,
        isBoard: true,
      });
      return { threadId };
    },
    "board.create_task": (demo, { projectId, ...fields }) => {
      if (!demo.projects.some((p) => p.id === projectId)) return null;
      const task: DemoTask = {
        id: `demo-task-${++ids}`,
        projectId,
        number: Math.max(0, ...tasks.map((t) => t.number)) + 1,
        status: "todo",
        priority: "medium",
        description: "",
        agent: {},
        createdAt: now(),
        updatedAt: now(),
        ...without(fields),
        title: fields.title,
      };
      tasks = [...tasks, task];
      onChange();
      return { task: cardOf(demo, task) };
    },
    "board.update_task": (_demo, { taskId, size, epicId, ...fields }) =>
      change(taskId, {
        ...without(fields),
        ...(size === undefined ? {} : { size: size ?? undefined }),
        ...(epicId === undefined ? {} : { epicId: epicId ?? undefined }),
      }),
    "board.move_task": (_demo, { taskId, status, beforeTaskId }) => {
      const task = find(taskId);
      if (!task) return null;
      const others = tasks.filter((t) => t !== task);
      const at = others.findIndex((t) => t.id === beforeTaskId);
      tasks = others.toSpliced(at < 0 ? others.length : at, 0, task);
      return change(taskId, { status });
    },
    "board.delete_task": (_demo, { taskId }) => {
      tasks = tasks.filter((t) => t.id !== taskId);
      onChange();
      return {};
    },
    "board.start_task": (demo, { taskId, agent }) => {
      const task = find(taskId);
      const project = demo.projects.find((p) => p.id === task?.projectId);
      if (!task || !project) return null;
      if (task.threadId) return { threadId: task.threadId };
      const threadId = `${taskId}-thread`;
      change(taskId, { threadId, status: "in_progress", startedAt: now() });
      const { number, title, description } = task;
      writing.create(
        demo,
        { ...emptyRow(threadId, project), title, taskNumber: number },
        agent ?? task.agent,
        {
          text: [`Work on Task ${number}: ${title}`, description]
            .filter(Boolean)
            .join("\n\n"),
        },
      );
      return { threadId };
    },
    "board.finish_task": (demo, { taskId, isConfirmed = false }) => {
      const task = find(taskId);
      if (!task) return null;
      const { threadId } = task;
      const asked = threadId ? finishThread(demo, threadId, isConfirmed) : null;
      if (asked?.needsConfirmation) return asked;
      return change(taskId, { status: "done", completedAt: now() });
    },
    "board.create_epic": (_demo, { projectId, title, color }) => {
      const epic = {
        id: `demo-epic-${++ids}`,
        title,
        color: color ?? COLOURS[epics.length % COLOURS.length],
      };
      epics = [...epics, { ...epic, projectId }];
      onChange();
      return { epic };
    },
    "board.update_epic": (_demo, { epicId, ...fields }) => {
      if (!epics.some((e) => e.id === epicId)) return null;
      epics = epics.map((e) =>
        e.id === epicId ? { ...e, ...without(fields) } : e,
      );
      onChange();
      return {};
    },
    "board.delete_epic": (_demo, { epicId }) => {
      epics = epics.filter((e) => e.id !== epicId);
      tasks = tasks.map((t) =>
        t.epicId === epicId ? { ...t, epicId: undefined } : t,
      );
      onChange();
      return {};
    },
    "board.remove_project": (demo, { projectId }) => {
      tasks = tasks.filter((t) => t.projectId !== projectId);
      epics = epics.filter((e) => e.projectId !== projectId);
      removeProject(demo, projectId);
      return {};
    },
  };

  const emptyRow = (
    id: string,
    project: { id: string; name: string },
  ): RemoteThread => ({
    id,
    title: null,
    projectId: project.id,
    projectName: project.name,
    taskNumber: null,
    state: "idle",
    runningSince: null,
    lastReplyAt: null,
    updatedAt: now(),
  });

  return {
    answers,
    /** What a board looks like, to tell whether it's another. */
    looks: (demo: ComputerLink, projectId: string) =>
      JSON.stringify([
        answers["board.get"](demo, { projectId }),
        tasks.map((t) => t.description),
      ]),
    /** The demo is gone. */
    forget: begin,
  };
}
