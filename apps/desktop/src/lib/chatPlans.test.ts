import { describe, expect, it } from "vitest";
import {
  applyPlanEvent,
  isPlanTabRequest,
  NO_PLANS,
  plansFromMessages,
  shownProposal,
  showsTodoList,
  todoProgress,
  todoSummary,
} from "./chatPlans";
import type { PlanEvent, PlanItem } from "./generated/chatEvents";
import type { PersistedMessage } from "./tauriApi";

const items = (...statuses: PlanItem["status"][]): PlanItem[] =>
  statuses.map((status, i) => ({ content: `Step ${i + 1}`, status }));

const todoEvent = (entries: PlanItem[]): PlanEvent => ({
  planId: "todos",
  plan: { kind: "items", entries },
});

const proposalEvent = (
  text: string,
  approval: "pending" | "approved" | "rejected" | null,
): PlanEvent => ({ planId: "plan", plan: { kind: "text", text, approval } });

function row(event: PlanEvent, id: number): PersistedMessage {
  return {
    id,
    role: "plan",
    content: JSON.stringify(event),
    toolCalls: null,
    createdAt: id,
    durationSeconds: null,
    attachments: [],
    fromConversationId: null,
    notice: null,
    turnReport: null,
  } as PersistedMessage;
}

describe("applyPlanEvent", () => {
  it("keeps the to-do list and the proposal apart, each updated in place", () => {
    let plans = applyPlanEvent(NO_PLANS, todoEvent(items("in_progress")));
    plans = applyPlanEvent(plans, proposalEvent("# Plan", "pending"));
    plans = applyPlanEvent(plans, todoEvent(items("completed", "pending")));
    expect(plans.todo?.entries).toEqual(items("completed", "pending"));
    expect(plans.proposal).toEqual({
      planId: "plan",
      text: "# Plan",
      approval: "pending",
    });
    plans = applyPlanEvent(plans, proposalEvent("# Plan", "approved"));
    expect(plans.proposal?.approval).toBe("approved");
  });

  it("clears only the plan a removal names, and an empty list is none", () => {
    let plans = applyPlanEvent(NO_PLANS, todoEvent(items("pending")));
    plans = applyPlanEvent(plans, proposalEvent("# Plan", null));
    const removed = applyPlanEvent(plans, { planId: "todos", plan: null });
    expect(removed.todo).toBeNull();
    expect(removed.proposal).not.toBeNull();
    // A removal of something it doesn't have changes nothing.
    expect(applyPlanEvent(removed, { planId: "todos", plan: null })).toBe(
      removed,
    );
    expect(applyPlanEvent(plans, todoEvent([])).todo).toBeNull();
  });
});

describe("plansFromMessages", () => {
  it("replays a saved transcript's plan rows, removals included", () => {
    const messages = [
      row(todoEvent(items("pending", "pending")), 1),
      { ...row(proposalEvent("# Plan", "approved"), 2) },
      { ...row(proposalEvent("x", null), 3), role: "assistant" },
      row({ planId: "todos", plan: null }, 4),
      { ...row(proposalEvent("x", null), 5), content: "not json" },
    ];
    expect(plansFromMessages(messages)).toEqual({
      todo: null,
      proposal: { planId: "plan", text: "# Plan", approval: "approved" },
    });
  });
});

describe("the to-do bar", () => {
  it("counts what's done and names the item in progress", () => {
    const progress = todoProgress(
      items("completed", "completed", "pending", "in_progress", "pending"),
    );
    expect(progress.done).toBe(2);
    expect(progress.total).toBe(5);
    expect(progress.current?.content).toBe("Step 4");
    expect(todoSummary(progress)).toBe("2 of 5 done");
    // Nothing in progress: the next one to do.
    expect(todoProgress(items("completed", "pending")).current?.content).toBe(
      "Step 2",
    );
    expect(todoProgress(items("completed", "cancelled")).current).toBeNull();
  });

  it("stays while there's work left or the turn runs, and goes after", () => {
    const todo = (entries: PlanItem[]) => ({ planId: "todos", entries });
    expect(showsTodoList(null, true)).toBe(false);
    expect(showsTodoList(todo([]), true)).toBe(false);
    expect(showsTodoList(todo(items("pending")), false)).toBe(true);
    expect(showsTodoList(todo(items("completed")), true)).toBe(true);
    expect(showsTodoList(todo(items("completed", "cancelled")), false)).toBe(
      false,
    );
  });
});

describe("plan approvals", () => {
  const request = {
    kind: "plan" as const,
    sessionId: "chat",
    parentSessionId: null,
    detail: "# From the request",
  };

  it("go to the Plan tab only for a chat's own plan, outside side chats", () => {
    expect(isPlanTabRequest(request, false)).toBe(true);
    expect(isPlanTabRequest(request, true)).toBe(false);
    expect(
      isPlanTabRequest({ ...request, parentSessionId: "parent" }, false),
    ).toBe(false);
    expect(isPlanTabRequest({ ...request, kind: "acp" }, false)).toBe(false);
  });

  it("show the agent's proposal, else the request's own text", () => {
    const plans = applyPlanEvent(NO_PLANS, proposalEvent("# Plan", "pending"));
    expect(shownProposal(plans, request)?.text).toBe("# Plan");
    expect(shownProposal(NO_PLANS, request)).toEqual({
      planId: "",
      text: "# From the request",
      approval: "pending",
    });
    expect(shownProposal(NO_PLANS, null)).toBeNull();
    // Asked again about a plan it already sent: waiting again.
    const answered = applyPlanEvent(NO_PLANS, proposalEvent("# P", "rejected"));
    expect(shownProposal(answered, request)?.approval).toBe("pending");
    expect(shownProposal(answered, null)?.approval).toBe("rejected");
  });
});
