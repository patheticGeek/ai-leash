// Made-up projects and threads for the nav panel's and the shell's stories.

import type { ThreadSummary } from "@ai-leash/core/types";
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
  title: string | null,
  projectRoot: string | null,
  repliedMinutesAgo: number | null = null,
  more: Partial<ThreadSummary> = {},
): ThreadSummary {
  const at = repliedMinutesAgo === null ? null : minutesAgo(repliedMinutesAgo);
  return {
    id,
    projectId: projectRoot,
    projectRoot,
    title,
    updatedAt: at ?? minutesAgo(0),
    lastReplyAt: at,
    done: false,
    worktreePath: null,
    backend: null,
    model: null,
    effort: null,
    agentMode: null,
    permissionMode: null,
    role: null,
    taskId: null,
    taskNumber: null,
    ...more,
  };
}

// The shop's own icon, as the app reads one from a project's folder; the
// other projects have none and show the folder.
export const FIXTURE_ICON = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="3" fill="#e5484d"/><path d="M4 6h8l-1 6H5z" fill="#fff"/></svg>',
)}`;

const SHOP = "/home/sam/shop";
const BLOG = "/home/sam/blog";

export const fixtureThreads = {
  auth: fixtureThread("auth", "Fix the login redirect", SHOP, 4),
  cart: fixtureThread("cart", "Cart totals round the wrong way", SHOP, 65, {
    taskId: "task-12",
    taskNumber: 12,
    worktreePath: "/home/sam/shop.worktrees/cart",
  }),
  search: fixtureThread("search", "Search results load twice", SHOP, 60 * 26),
  feed: fixtureThread("feed", "Add an RSS feed", BLOG, 12),
  loose: fixtureThread("loose", "Which Postgres index fits?", null, 180),
};

export const fixtureProjects: NavProject[] = [
  {
    path: SHOP,
    name: "shop",
    threadId: "shop-project",
    threads: [fixtureThreads.auth, fixtureThreads.cart, fixtureThreads.search],
  },
  { path: BLOG, name: "blog", threads: [fixtureThreads.feed] },
];

export const fixtureMoreProjects: NavProject[] = [
  { path: "/home/sam/dotfiles", name: "dotfiles", threads: [] },
  { path: "/home/sam/notes", name: "notes", threads: [] },
];

export const fixtureDone = Array.from({ length: 7 }, (_, i) =>
  fixtureThread(`done-${i + 1}`, `Finished thread ${i + 1}`, SHOP, 60 * i, {
    done: true,
  }),
);
