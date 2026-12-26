// Starting a thread in the demo: where it can work, and the thread itself,
// which is the user's from then on (`demoWriting`). Made up, as all of the
// demo.

import type { GitWorktree, NewWorktree, Project } from "@ai-leash/core/types";
import type { DemoDesk } from "./demoDesk";
import { type DemoMethods, type DemoPart, failed, notFound } from "./demoPart";

interface Repository {
  /** The main one first. */
  worktrees: GitWorktree[];
  /** Checked out nowhere. */
  freeBranches: string[];
  /** Not committed yet. */
  changed: string[];
}

/** By project. The others don't use git. */
const REPOSITORIES: Record<string, Repository> = {
  "demo-studio": {
    worktrees: [
      { path: "/home/demo/code/studio", branch: "main", isPrimary: true },
      {
        path: "/home/demo/code/studio.worktrees/task-12",
        branch: "task/12-speed-up-checkout",
      },
      {
        path: "/home/demo/code/studio.worktrees/task-9",
        branch: "task/9-flaky-upload-test",
      },
    ],
    freeBranches: ["new-gallery"],
    changed: ["scripts/bundle.ts", "src/gallery/Gallery.tsx"],
  },
};

export const usesGit = (projectId: string) => projectId in REPOSITORIES;

const TITLE_LENGTH = 60;

/** `write`: what's done in a thread that's there. */
export function starting(desk: DemoDesk, write: DemoMethods): DemoPart {
  // The worktrees made for new threads.
  const made = new Map<string, GitWorktree[]>();
  const worktreesOf = (projectId = "") => [
    ...(REPOSITORIES[projectId]?.worktrees ?? []),
    ...(made.get(projectId) ?? []),
  ];
  const branchesOf = (projectId = "") => {
    const checkedOut = worktreesOf(projectId).flatMap((w) => w.branch ?? []);
    const free = REPOSITORIES[projectId]?.freeBranches ?? [];
    return [...checkedOut, ...free.filter((b) => !checkedOut.includes(b))];
  };

  function makeWorktree(project: Project, { branch, base }: NewWorktree) {
    if (base && branchesOf(project.id).includes(branch)) {
      throw failed(`A branch named '${branch}' already exists.`);
    }
    const folder = branch.replaceAll("/", "-");
    const path = `${project.rootPath}.worktrees/${folder}`;
    made.set(project.id, [...(made.get(project.id) ?? []), { path, branch }]);
    return path;
  }

  return {
    methods: {
      "git.worktrees": ({ checkout: { projectId = "" } }) => ({
        worktrees: worktreesOf(projectId),
        isNotARepository: !(projectId in REPOSITORIES),
      }),
      "git.branches": ({ checkout: { projectId = "" } }) => ({
        branches: branchesOf(projectId).map((name, i) => ({
          name,
          isCurrent: i === 0,
        })),
        isNotARepository: !(projectId in REPOSITORIES),
      }),
      "files.changes": ({ checkout: { projectId = "" } }) => ({
        files: (REPOSITORIES[projectId]?.changed ?? []).map((path) => ({
          path,
          change: "modified",
        })),
        isNotARepository: !(projectId in REPOSITORIES),
      }),
      "composer.starting_context": ({ projectId }) => ({
        agentsMd: projectId ? ["AGENTS.md"] : [],
        hasGlobalMemory: true,
        hasProjectMemory: projectId !== undefined,
        skillCount: 1,
        actionCount: projectId ? 3 : 0,
      }),
      "threads.start": (params) => {
        const { threadId, projectId, newWorktree, pick, command } = params;
        const { clientId = "", text = "", attachments = [] } = params;
        const known = desk.threadOf(threadId);
        if (known) return { thread: known };
        const project = desk.projects().find((p) => p.id === projectId);
        if (projectId && !project) throw notFound("That project is gone.");
        const worktreePath =
          project && newWorktree
            ? makeWorktree(project, newWorktree)
            : params.worktreePath;
        const [line] = (command ?? text).trim().split("\n");
        const thread = {
          id: threadId,
          title: line.slice(0, TITLE_LENGTH) || undefined,
          projectId,
          worktreePath,
          pick,
          state: "idle" as const,
          updatedAt: Math.floor(Date.now() / 1000),
        };
        desk.addThread(thread);
        if (command) write["threads.run_command"]?.({ threadId, command });
        else if (text || attachments.length > 0) {
          write["threads.send"]?.({ threadId, clientId, text, attachments });
        }
        return { thread: desk.threadOf(threadId) ?? thread };
      },
    },
    topics: {},
    forget: () => made.clear(),
  };
}
