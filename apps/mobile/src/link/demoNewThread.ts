// Starting a thread in the demo: where it can work, who would answer, and the
// thread itself, which is the user's from then on (`demoWriting`). Made up, as
// all of the demo.

import type {
  NewThreadMethods,
  RemoteMethods,
  RemoteThread,
} from "@ai-leash/core/remote";
import { DEMO_AGENTS, demoOptions, findDemoFiles } from "./demoAgents";
import type { DemoWriting } from "./demoWriting";
import type { ComputerLink } from "./hostLink";

/** As `ComposeAnswers`. */
export type NewThreadAnswers = {
  [M in keyof NewThreadMethods]: (
    demo: ComputerLink,
    params: NewThreadMethods[M]["params"],
  ) => NewThreadMethods[M]["result"] | null;
};

type Checkouts = RemoteMethods["new_thread.checkouts"]["result"];

/** By project. The others don't use git. */
const CHECKOUTS: Record<string, Checkouts> = {
  "demo-studio": {
    main: { branch: "main", changedFiles: 2 },
    worktrees: [
      {
        path: "/home/demo/code/studio.worktrees/task-12",
        branch: "task/12-speed-up-checkout",
      },
      {
        path: "/home/demo/code/studio.worktrees/task-9",
        branch: "task/9-flaky-upload-test",
      },
    ],
    branches: [
      "main",
      "task/12-speed-up-checkout",
      "task/9-flaky-upload-test",
      "new-gallery",
    ],
  },
};

const TITLE_LENGTH = 60;

export function createDemoNewThread(writing: DemoWriting): {
  answers: NewThreadAnswers;
  forget: () => void;
} {
  // The worktrees made for new threads.
  const made = new Map<string, Checkouts["worktrees"]>();
  const checkoutsOf = (projectId = ""): Checkouts => {
    const known = CHECKOUTS[projectId];
    if (!known) return { worktrees: [], branches: [] };
    const own = made.get(projectId) ?? [];
    const branches = own.flatMap(({ branch }) => branch ?? []);
    return {
      ...known,
      worktrees: [...known.worktrees, ...own],
      branches: [...new Set([...known.branches, ...branches])],
    };
  };

  const answers: NewThreadAnswers = {
    "new_thread.projects": ({ projects }) => ({
      projects: projects.map((project) => ({
        ...project,
        path: `~/code/${project.name}`,
      })),
    }),
    "new_thread.options": (_demo, { projectId: _, ...picks }) =>
      demoOptions(picks),
    "new_thread.models": () => ({ agents: DEMO_AGENTS }),
    "new_thread.checkouts": (_demo, { projectId }) => checkoutsOf(projectId),
    "new_thread.starts_with": (_demo, { projectId }) => ({
      agentsMd: projectId ? ["AGENTS.md"] : [],
      globalMemory: true,
      projectMemory: projectId !== undefined,
      skills: 1,
      actions: projectId ? 3 : 0,
    }),
    "new_thread.files": (_demo, { query }) => ({ files: findDemoFiles(query) }),
    "new_thread.threads": (demo, { projectId = null }) => ({
      threads: writing.mentionable(demo, projectId),
    }),
    "new_thread.start": (demo, params) => {
      const { threadId, projectId = null, newWorktree, command } = params;
      if (demo.threads.some((t) => t.id === threadId)) return { threadId };
      const project = demo.projects.find((p) => p.id === projectId);
      if (projectId !== null && !project) return null;
      if (project && newWorktree) {
        const { branch, base } = newWorktree;
        if (base && checkoutsOf(project.id).branches.includes(branch)) {
          throw new Error(`A branch named '${branch}' already exists.`);
        }
        const folder = branch.replaceAll("/", "-");
        const path = `/home/demo/code/${project.name}.worktrees/${folder}`;
        const others = made.get(project.id) ?? [];
        made.set(project.id, [...others, { path, branch }]);
      }
      const { text = "", attachments } = params;
      const [line] = (command ?? text).trim().split("\n");
      const row: RemoteThread = {
        id: threadId,
        title: line.slice(0, TITLE_LENGTH) || "New thread",
        projectId,
        projectName: project?.name ?? null,
        taskNumber: null,
        state: "idle",
        runningSince: null,
        lastReplyAt: null,
        updatedAt: Math.floor(Date.now() / 1000),
      };
      const { projectId: _p, threadId: _t, ...picks } = params;
      writing.create(demo, row, picks, { text, attachments, command });
      return { threadId };
    },
  };
  return { answers, forget: () => made.clear() };
}
