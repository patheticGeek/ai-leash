// The branches and worktrees of the demo's one project that uses git, which the
// user can change. Made up, as all of the demo.

import type { CheckoutRef, GitWorktree } from "@ai-leash/core/types";
import { fixedWorktree } from "@ai-leash/core/workspace";
import type { DemoDesk } from "./demoDesk";
import { type DemoPart, failed, notFound } from "./demoPart";

const PROJECT = "demo-studio";
const FOLDER = "/home/demo/code/studio";
const pathOf = (branch: string) =>
  `${FOLDER}.worktrees/${branch.replaceAll("/", "-")}`;
const CHECKOUT = `${FOLDER}.worktrees/task-12`;
const TESTS = `${FOLDER}.worktrees/task-9`;

/** The demo's threads that have a worktree. */
const WORKTREE_OF: Record<string, string> = {
  "demo-checkout": CHECKOUT,
  "demo-tests": TESTS,
};

const first = () => ({
  branches: [
    "main",
    "task/12-speed-up-checkout",
    "task/9-flaky-upload-test",
    "new-gallery",
    "old-prices",
  ],
  /** The main one first. */
  worktrees: [
    { path: FOLDER, branch: "main", isPrimary: true },
    { path: CHECKOUT, branch: "task/12-speed-up-checkout" },
    { path: TESTS, branch: "task/9-flaky-upload-test" },
  ] as GitWorktree[],
});

/** What git wouldn't delete without being forced. */
const UNMERGED = "new-gallery";
const CHANGED = [CHECKOUT, TESTS];

/** Not committed in the main checkout. */
export const UNCOMMITTED = ["scripts/bundle.ts", "src/gallery/Gallery.tsx"];

export const usesGit = (projectId: string) => projectId === PROJECT;

export type DemoGit = ReturnType<typeof createDemoGit>;

export function createDemoGit(desk: DemoDesk) {
  let now = first();
  const worktreeOf = new Map(Object.entries(WORKTREE_OF));

  /** The worktree a checkout is. Null: git doesn't know the folder. */
  function placeOf({
    threadId,
    projectId,
    worktreePath,
  }: CheckoutRef): GitWorktree | null {
    const thread = threadId ? desk.threadOf(threadId) : undefined;
    const project = threadId ? thread?.projectId : projectId;
    if (!desk.projects().some((p) => p.id === project)) {
      throw notFound("That project is gone.");
    }
    if (!project || !usesGit(project)) return null;
    const path = threadId
      ? (thread?.worktreePath ?? worktreeOf.get(threadId))
      : worktreePath;
    return now.worktrees.find((w) => w.path === path) ?? now.worktrees[0];
  }

  desk.nameBranches(({ id, projectId, worktreePath }) => {
    if (!projectId || !usesGit(projectId)) return;
    const path = worktreePath ?? worktreeOf.get(id);
    // A task's own worktree isn't listed: its thread says what's in it.
    if (!path) return now.worktrees[0].branch;
    return now.worktrees.find((w) => w.path === path)?.branch;
  });

  function addBranch(branch: string, base: string | undefined) {
    if (base === undefined) return;
    if (now.branches.includes(branch)) {
      throw failed(`fatal: a branch named '${branch}' already exists`);
    }
    now.branches = [branch, ...now.branches];
  }

  /** `base`: the branch is new, and made off that. Its folder. */
  function addWorktree(branch: string, base: string | undefined) {
    addBranch(branch, base);
    const path = pathOf(branch);
    now.worktrees = [...now.worktrees, { path, branch }];
    return path;
  }

  const part: DemoPart = {
    methods: {
      "git.branches": ({ checkout }) => {
        const place = placeOf(checkout);
        if (!place) return { branches: [], isNotARepository: true };
        const { branch: current } = place;
        const others = now.branches.filter((name) => name !== current);
        return {
          branches: [
            ...(current ? [{ name: current, isCurrent: true }] : []),
            ...others.map((name) => ({ name })),
          ],
        };
      },
      "git.worktrees": ({ checkout }) => {
        const place = placeOf(checkout);
        if (!place) return { worktrees: [], isNotARepository: true };
        return {
          worktrees: now.worktrees.map((worktree) =>
            worktree === place ? { ...worktree, isCurrent: true } : worktree,
          ),
        };
      },
      "git.switch": ({ checkout, branch, base }) => {
        const place = placeOf(checkout);
        if (!place) throw failed("fatal: not a git repository");
        addBranch(branch, base);
        now.worktrees = now.worktrees.map((worktree) =>
          worktree === place ? { ...worktree, branch } : worktree,
        );
        return {};
      },
      "git.create_worktree": ({ checkout, branch, base }) => {
        if (!placeOf(checkout)) throw failed("fatal: not a git repository");
        return { path: addWorktree(branch, base) };
      },
      "git.delete_worktree": ({ path, isForced }) => {
        if (!isForced && CHANGED.includes(path)) {
          throw failed(
            `fatal: '${path}' contains modified or untracked files, use --force to delete it`,
          );
        }
        now.worktrees = now.worktrees.filter((w) => w.path !== path);
        // Its threads go on in the main checkout.
        for (const { id, worktreePath } of desk.threads()) {
          if (worktreePath !== path) continue;
          desk.change(id, { worktreePath: undefined });
        }
        return {};
      },
      "threads.switch_worktree": ({ threadId, worktreePath, newWorktree }) => {
        const thread = desk.threadOf(threadId);
        if (!thread) throw notFound("This thread isn't in the demo.");
        if (!placeOf({ threadId })) throw failed("fatal: not a git repository");
        if (thread.state === "running") {
          throw failed(fixedWorktree({}, true)?.why ?? "");
        }
        const path = newWorktree
          ? addWorktree(newWorktree.branch, newWorktree.base)
          : worktreePath;
        const isKnown = now.worktrees.some((w) => w.path === path);
        if (path !== undefined && !isKnown) {
          throw failed("That worktree isn't there any more.");
        }
        worktreeOf.delete(threadId);
        const isMain = path === undefined || path === FOLDER;
        desk.change(threadId, { worktreePath: isMain ? undefined : path });
        return {};
      },
      "git.delete_branch": ({ branch, isForced }) => {
        if (!isForced && branch === UNMERGED) {
          throw failed(`error: the branch '${branch}' is not fully merged`);
        }
        now.branches = now.branches.filter((name) => name !== branch);
        return {};
      },
    },
    topics: {},
    forget: () => {
      now = first();
    },
  };

  return { part, placeOf, addWorktree };
}
