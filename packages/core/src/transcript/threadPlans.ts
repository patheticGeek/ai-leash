// A thread's current plans, apart from its transcript: the to-do list pinned
// above the message box (the desktop app's `TodoDrawer`) and the plan-mode
// proposal its Plan tab shows (`PlanTab`). The transcript keeps a row per
// plan per turn (`applyPlan` in `threadEntries.ts`), but a removal there only
// takes away this turn's row; these are what the agent has now. Fed by
// `thread://{id}/plan` (`applyPlanEvent`) and rebuilt from a saved transcript
// (`plansFromMessages`), whose `plan` rows include the removals.
//
// One shape for every agent: a list of items is the to-do list, a written
// plan (Markdown) the proposal. No vendor checks.

import type {
  PermissionRequest,
  PlanApproval,
  PlanEvent,
  PlanItem,
} from "../types/generated/threadEvents.ts";
import type { PersistedMessage } from "../types/threads.ts";

export interface TodoList {
  planId: string;
  entries: PlanItem[];
}

export interface PlanProposal {
  planId: string;
  text: string;
  // `null`: a plan to read, not one waiting on the user.
  approval: PlanApproval | null;
}

export interface ThreadPlans {
  todo: TodoList | null;
  proposal: PlanProposal | null;
}

export const NO_PLANS: ThreadPlans = { todo: null, proposal: null };

// The agent's plan changed. A list replaces the to-do list and a written
// plan the proposal; `plan: null` removes whichever holds that plan id. An
// empty list is no list.
export function applyPlanEvent(
  plans: ThreadPlans,
  event: PlanEvent,
): ThreadPlans {
  const { planId, plan } = event;
  if (plan === null) {
    const todo = plans.todo?.planId === planId ? null : plans.todo;
    const proposal = plans.proposal?.planId === planId ? null : plans.proposal;
    return todo === plans.todo && proposal === plans.proposal
      ? plans
      : { todo, proposal };
  }
  if (plan.kind === "items") {
    return {
      ...plans,
      todo: plan.entries.length > 0 ? { planId, entries: plan.entries } : null,
    };
  }
  // The same plan id can't be both: a list that became text moves over.
  return {
    todo: plans.todo?.planId === planId ? null : plans.todo,
    proposal: { planId, text: plan.text, approval: plan.approval },
  };
}

// A saved transcript's plans: its `plan` rows (each a `PlanEvent` as JSON,
// a removal's `plan` null) replayed in order.
export function plansFromMessages(messages: PersistedMessage[]): ThreadPlans {
  let plans = NO_PLANS;
  for (const message of messages) {
    if (message.role !== "plan") continue;
    try {
      plans = applyPlanEvent(plans, JSON.parse(message.content) as PlanEvent);
    } catch {
      // A row that isn't a plan event changes nothing.
    }
  }
  return plans;
}

export interface TodoProgress {
  done: number;
  total: number;
  // What the agent is on: the first item in progress, else the first one
  // still to do; null once nothing's left.
  current: PlanItem | null;
}

const FINISHED = new Set<PlanItem["status"]>(["completed", "cancelled"]);

export function todoProgress(entries: PlanItem[]): TodoProgress {
  const done = entries.filter((e) => e.status === "completed").length;
  const current =
    entries.find((e) => e.status === "in_progress") ??
    entries.find((e) => !FINISHED.has(e.status)) ??
    null;
  return { done, total: entries.length, current };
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
  if (!todo || todo.entries.length === 0) return false;
  if (isTurnRunning) return true;
  return todo.entries.some((e) => !FINISHED.has(e.status));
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
