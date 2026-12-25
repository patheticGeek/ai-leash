// A thread's current plans, apart from its transcript: the to-do list pinned
// above the message box (the desktop app's `TodoDrawer`) and the plan-mode
// proposal its Plan tab shows (`PlanTab`). The transcript keeps an item per
// plan per turn; these are what the agent has now, of the whole thread, also
// of the items that aren't loaded (`ThreadSnapshot.plans`).
//
// One shape for every agent: a list of items is the to-do list, a written
// plan (Markdown) the proposal. No vendor checks.

import type {
  PlanApproval,
  PlanItem,
  ThreadItem,
} from "../types/generated/host.ts";
import type { PermissionRequest } from "../types/generated/threadEvents.ts";

export interface TodoList {
  planId: string;
  items: PlanItem[];
}

export interface PlanProposal {
  planId: string;
  text: string;
  // Left out: a plan to read, not one waiting on the user.
  approval?: PlanApproval;
}

export interface ThreadPlans {
  todo: TodoList | null;
  proposal: PlanProposal | null;
}

export const NO_PLANS: ThreadPlans = { todo: null, proposal: null };

// What `item`, the latest so far, makes of the plans. A list replaces the
// to-do list and a written plan the proposal; a plan that's gone takes away
// whichever holds its id. An empty list is no list.
export function applyPlan(plans: ThreadPlans, item: ThreadItem): ThreadPlans {
  if (item.type !== "plan" || item.plan?.kind === "unknown") return plans;
  const { planId, plan } = item;
  if (!plan) {
    const todo = plans.todo?.planId === planId ? null : plans.todo;
    const proposal = plans.proposal?.planId === planId ? null : plans.proposal;
    return todo === plans.todo && proposal === plans.proposal
      ? plans
      : { todo, proposal };
  }
  if (plan.kind === "items") {
    return {
      ...plans,
      todo: plan.items.length > 0 ? { planId, items: plan.items } : null,
    };
  }
  // The same plan id can't be both: a list that became text moves over.
  const { text, approval } = plan;
  return {
    todo: plans.todo?.planId === planId ? null : plans.todo,
    proposal: { planId, text, ...(approval ? { approval } : {}) },
  };
}

export interface TodoProgress {
  done: number;
  total: number;
  // What the agent is on: the first item in progress, else the first one
  // still to do; null once nothing's left.
  current: PlanItem | null;
}

const FINISHED = new Set<PlanItem["status"]>(["completed", "cancelled"]);

export function todoProgress(items: PlanItem[]): TodoProgress {
  const done = items.filter((e) => e.status === "completed").length;
  const current =
    items.find((e) => e.status === "in_progress") ??
    items.find((e) => !FINISHED.has(e.status)) ??
    null;
  return { done, total: items.length, current };
}

// The compact bar's one line: "2 of 5 done".
export function todoSummary(progress: TodoProgress): string {
  return `${progress.done} of ${progress.total} done`;
}

// Whether the to-do list stays pinned above the message box: while it has
// items, until every one is finished and the turn has ended (the work is
// done; the transcript keeps the list).
export function showsTodoList(
  todo: TodoList | null,
  isTurnRunning: boolean,
): todo is TodoList {
  if (!todo || todo.items.length === 0) return false;
  if (isTurnRunning) return true;
  return todo.items.some((e) => !FINISHED.has(e.status));
}

// Whether a pending permission is a plan approval the thread's Plan tab
// answers: a `plan` request asked by the thread itself (`threadId` — a
// sub-agent's, routed to its parent, keeps the generic prompt) in a
// thread with a side panel of its own (not a side thread, which lives
// in one).
export function isPlanTabRequest(
  request: Pick<PermissionRequest, "kind" | "ownerThreadId" | "threadId">,
  isSideThread: boolean,
): boolean {
  return (
    request.kind === "plan" && request.ownerThreadId === null && !isSideThread
  );
}

// What the Plan tab shows: the agent's proposal, or, from an agent that
// asked for approval without sending its plan as a plan, the request's own
// text.
export function shownProposal(
  plans: ThreadPlans,
  request: Pick<PermissionRequest, "detail"> | null,
): PlanProposal | null {
  if (plans.proposal) {
    return request && plans.proposal.approval !== "pending"
      ? { ...plans.proposal, approval: "pending" }
      : plans.proposal;
  }
  if (request?.detail.trim()) {
    return { planId: "", text: request.detail, approval: "pending" };
  }
  return null;
}
