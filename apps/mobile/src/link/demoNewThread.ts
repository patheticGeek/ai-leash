// Starting a thread in the demo: where it can work, who would answer, and the
// thread itself, which is the user's from then on (`demoWriting`). Made up, as
// all of the demo.

import type { NewThreadMethods, RemoteThread } from "@ai-leash/core/remote";
import { DEMO_AGENTS, demoOptions, findDemoFiles } from "./demoAgents";
import type { DemoGit } from "./demoGit";
import type { DemoWriting } from "./demoWriting";
import type { ComputerLink } from "./hostLink";

/** As `ComposeAnswers`. */
export type NewThreadAnswers = {
  [M in keyof NewThreadMethods]: (
    demo: ComputerLink,
    params: NewThreadMethods[M]["params"],
  ) => NewThreadMethods[M]["result"] | null;
};

const TITLE_LENGTH = 60;

export function createDemoNewThread(
  writing: DemoWriting,
  git: DemoGit,
): { answers: NewThreadAnswers } {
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
    "new_thread.checkouts": (_demo, { projectId }) =>
      git.checkoutsOf(projectId),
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
      const worktree =
        project && newWorktree
          ? git.addWorktree(newWorktree.branch, newWorktree.base)
          : params.worktree;
      if (worktree) git.putThread(threadId, worktree);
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
  return { answers };
}
