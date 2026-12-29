// Made-up projects and threads for the nav panel's and the shell's stories.

import type { Thread } from "@ai-leash/core/types";
import type { UiHost } from "../host";
import { createStaticUiHost } from "../host";
import type { NavProject } from "./NavPanel";

// The stories' clock stands still, so ages and timers read the same in every
// run and screenshot.
export const FIXTURE_NOW = Date.UTC(2026, 5, 15, 12, 0, 0);
export const fixtureHost: UiHost = {
  ...createStaticUiHost(),
  now: () => FIXTURE_NOW,
};

const minutesAgo = (minutes: number) => FIXTURE_NOW / 1000 - minutes * 60;

export function fixtureThread(
  id: string,
  title: string | undefined,
  projectId: string | undefined,
  repliedMinutesAgo?: number,
  more: Partial<Thread> = {},
): Thread {
  const at =
    repliedMinutesAgo === undefined ? undefined : minutesAgo(repliedMinutesAgo);
  return {
    id,
    projectId,
    title,
    updatedAt: at ?? minutesAgo(0),
    lastReplyAt: at,
    state: "idle",
    ...more,
  };
}

// The shop's own icon, as the app reads one from a project's folder; the
// other projects have none and show the folder.
export const FIXTURE_ICON = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="3" fill="#e5484d"/><path d="M4 6h8l-1 6H5z" fill="#fff"/></svg>',
)}`;

const SHOP = "shop-id";
const BLOG = "blog-id";

export const fixtureThreads = {
  auth: fixtureThread("auth", "Fix the login redirect", SHOP, 4),
  cart: fixtureThread("cart", "Cart totals round the wrong way", SHOP, 65, {
    taskId: "task-12",
    taskNumber: 12,
    linkedTasks: [
      { id: "task-12", number: 12, title: "Cart totals round the wrong way" },
      { id: "task-14", number: 14, label: "ENG-482", title: "Test the totals" },
    ],
    worktreePath: "/home/sam/shop.worktrees/cart",
  }),
  search: fixtureThread("search", "Search results load twice", SHOP, 60 * 26),
  feed: fixtureThread("feed", "Add an RSS feed", BLOG, 12),
  loose: fixtureThread("loose", "Which Postgres index fits?", undefined, 180),
};

export const fixtureProjects: NavProject[] = [
  {
    id: SHOP,
    path: "/home/sam/shop",
    name: "shop",
    threadId: "shop-project",
    threads: [fixtureThreads.auth, fixtureThreads.cart, fixtureThreads.search],
  },
  {
    id: BLOG,
    path: "/home/sam/blog",
    name: "blog",
    threads: [fixtureThreads.feed],
  },
];

export const fixtureMoreProjects: NavProject[] = [
  {
    id: "dotfiles-id",
    path: "/home/sam/dotfiles",
    name: "dotfiles",
    threads: [],
  },
  { id: "notes-id", path: "/home/sam/notes", name: "notes", threads: [] },
];

export const fixtureDone = Array.from({ length: 7 }, (_, i) =>
  fixtureThread(`done-${i + 1}`, `Finished thread ${i + 1}`, SHOP, 60 * i, {
    isDone: true,
  }),
);
