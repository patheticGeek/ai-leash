// The branches and worktrees of the demo's one project that uses git, which the
// user can change. Made up, as all of the demo.

import type {
  GitMethods,
  RemoteCheckout,
  RemoteWorktree,
} from "@ai-leash/core/remote";
import type { ComputerLink } from "./hostLink";

/** As `ComposeAnswers`. */
export type GitAnswers = {
  [M in keyof GitMethods]: (
    demo: ComputerLink,
    params: GitMethods[M]["params"],
  ) => GitMethods[M]["result"] | null;
};

const PROJECT = "demo-studio";
const FOLDER = "/home/demo/code/studio";
const pathOf = (branch: string) =>
  `${FOLDER}.worktrees/${branch.replaceAll("/", "-")}`;
const CHECKOUT = `${FOLDER}.worktrees/task-12`;
const TESTS = `${FOLDER}.worktrees/task-9`;

/** The threads that have a worktree. The others work in the main checkout. */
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
  worktrees: [
    { path: FOLDER, branch: "main", isPrimary: true },
    { path: CHECKOUT, branch: "task/12-speed-up-checkout" },
    { path: TESTS, branch: "task/9-flaky-upload-test" },
  ] as RemoteWorktree[],
});

/** What git wouldn't delete without being forced. */
const UNMERGED = "new-gallery";
const CHANGED = [CHECKOUT, TESTS];

export type DemoGit = ReturnType<typeof createDemoGit>;

/** `onChange`: a checkout is on another branch. */
export function createDemoGit(onChange: () => void) {
  let now = first();
  const worktreeOf = new Map(Object.entries(WORKTREE_OF));

  /** Null: git doesn't know the folder. */
  function placeOf(
    demo: ComputerLink,
    { threadId, projectId }: RemoteCheckout,
  ): { current: RemoteWorktree } | null | undefined {
    const project = threadId
      ? demo.threads.find((t) => t.id === threadId)?.projectId
      : demo.projects.find((p) => p.id === projectId)?.id;
    if (!project) return undefined;
    if (project !== PROJECT) return null;
    const path = worktreeOf.get(threadId ?? "");
    const [main] = now.worktrees;
    return { current: now.worktrees.find((w) => w.path === path) ?? main };
  }

  function addBranch(branch: string, base: string | undefined) {
    if (base === undefined) return;
    if (now.branches.includes(branch)) {
      throw new Error(`fatal: a branch named '${branch}' already exists`);
    }
    now.branches = [branch, ...now.branches];
  }

  function addWorktree(branch: string, base: string | undefined) {
    addBranch(branch, base);
    const path = pathOf(branch);
    now.worktrees = [...now.worktrees, { path, branch }];
    return path;
  }

  const answers: GitAnswers = {
    "git.branches": (demo, checkout) => {
      const place = placeOf(demo, checkout);
      if (place === undefined) return null;
      if (place === null) return { branches: [], isNotARepository: true };
      const { branch: current } = place.current;
      const others = now.branches.filter((name) => name !== current);
      return {
        branches: [
          ...(current ? [{ name: current, isCurrent: true }] : []),
          ...others.map((name) => ({ name })),
        ],
      };
    },
    "git.worktrees": (demo, checkout) => {
      const place = placeOf(demo, checkout);
      if (place === undefined) return null;
      if (place === null) return { worktrees: [], isNotARepository: true };
      return {
        worktrees: now.worktrees.map((worktree) =>
          worktree === place.current
            ? { ...worktree, isCurrent: true }
            : worktree,
        ),
      };
    },
    "git.switch": (demo, { branch, base, worktreePath, ...checkout }) => {
      const place = placeOf(demo, checkout as RemoteCheckout);
      const isIt = (worktree: RemoteWorktree) =>
        worktreePath === undefined
          ? worktree === place?.current
          : worktree.path === worktreePath;
      if (!place || !now.worktrees.some(isIt)) return null;
      addBranch(branch, base);
      now.worktrees = now.worktrees.map((worktree) =>
        isIt(worktree) ? { ...worktree, branch } : worktree,
      );
      onChange();
      return {};
    },
    "git.create_worktree": (demo, { branch, base, ...checkout }) =>
      placeOf(demo, checkout as RemoteCheckout)
        ? { path: addWorktree(branch, base) }
        : null,
    "git.delete_worktree": (_demo, { path, isForced }) => {
      if (!isForced && CHANGED.includes(path)) {
        throw new Error(
          `fatal: '${path}' contains modified or untracked files, use --force to delete it`,
        );
      }
      now.worktrees = now.worktrees.filter((w) => w.path !== path);
      return {};
    },
    "git.delete_branch": (_demo, { branch, isForced }) => {
      if (!isForced && branch === UNMERGED) {
        throw new Error(`error: the branch '${branch}' is not fully merged`);
      }
      now.branches = now.branches.filter((name) => name !== branch);
      return {};
    },
  };

  return {
    answers,
    /** Where a new thread can work. */
    checkoutsOf(projectId: string | undefined) {
      if (projectId !== PROJECT) return { worktrees: [], branches: [] };
      const [{ branch }, ...worktrees] = now.worktrees;
      return {
        main: { ...(branch ? { branch } : {}), changedFiles: 2 },
        worktrees,
        branches: now.branches,
      };
    },
    addWorktree,
    /** What the thread's checkout is on. */
    branchOf: (demo: ComputerLink, threadId: string) =>
      placeOf(demo, { threadId })?.current.branch,
    /** A new thread's, for good. */
    putThread: (threadId: string, worktree: string) =>
      worktreeOf.set(threadId, worktree),
    /** The demo is gone. */
    forget: () => {
      now = first();
      for (const id of worktreeOf.keys()) {
        if (!(id in WORKTREE_OF)) worktreeOf.delete(id);
      }
    },
  };
}
