// Starting a thread in the demo: where it can work, and the thread itself,
// which is the user's from then on (`demoWriting`). Made up, as all of the
// demo.

import type { DemoDesk } from "./demoDesk";
import { type DemoGit, UNCOMMITTED, usesGit } from "./demoGit";
import { type DemoMethods, type DemoPart, notFound } from "./demoPart";

const TITLE_LENGTH = 60;

/** `write`: what's done in a thread that's there. */
export function starting(
  desk: DemoDesk,
  write: DemoMethods,
  git: DemoGit,
): DemoPart {
  return {
    methods: {
      "files.changes": ({ checkout: { projectId = "" } }) => ({
        files: (usesGit(projectId) ? UNCOMMITTED : []).map((path) => ({
          path,
          change: "modified",
        })),
        isNotARepository: !usesGit(projectId),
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
            ? git.addWorktree(newWorktree.branch, newWorktree.base)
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
  };
}
