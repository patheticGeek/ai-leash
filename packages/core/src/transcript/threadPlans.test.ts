import { describe, expect, it } from "vitest";
import type { Plan, PlanItem, ThreadItem } from "../types/generated/host.ts";
import {
  applyPlan,
  isPlanTabRequest,
  NO_PLANS,
  shownProposal,
  showsTodoList,
  type ThreadPlans,
  todoProgress,
  todoSummary,
} from "./threadPlans.ts";

const items = (...statuses: PlanItem["status"][]): PlanItem[] =>
  statuses.map((status, i) => ({ text: `Step ${i + 1}`, status }));

const item = (planId: string, plan?: Plan): ThreadItem => ({
  type: "plan",
  id: { messageId: 1, part: 0 },
  at: 0,
  planId,
  ...(plan ? { plan } : {}),
});

const todo = (items: PlanItem[]) => item("todos", { kind: "items", items });

const proposal = (
  text: string,
  approval?: "pending" | "approved" | "rejected",
) => item("plan", { kind: "text", text, ...(approval ? { approval } : {}) });

const plansOf = (...items: ThreadItem[]): ThreadPlans =>
  items.reduce(applyPlan, NO_PLANS);

describe("applyPlan", () => {
  it("keeps the to-do list and the proposal apart, each updated in place", () => {
    const plans = plansOf(
      todo(items("in_progress")),
      proposal("# Plan", "pending"),
      todo(items("completed", "pending")),
    );
    expect(plans.todo?.items).toEqual(items("completed", "pending"));
    expect(plans.proposal).toEqual({
      planId: "plan",
      text: "# Plan",
      approval: "pending",
    });
    const next = applyPlan(plans, proposal("# Plan", "approved"));
    expect(next.proposal?.approval).toBe("approved");
  });

  it("clears only the plan a removal names, and an empty list is none", () => {
    const plans = plansOf(todo(items("pending")), proposal("# Plan"));
    const removed = applyPlan(plans, item("todos"));
    expect(removed.todo).toBeNull();
    expect(removed.proposal).toEqual({ planId: "plan", text: "# Plan" });
    // A removal of something it doesn't have changes nothing.
    expect(applyPlan(removed, item("todos"))).toBe(removed);
    expect(applyPlan(plans, todo([])).todo).toBeNull();
  });

  it("minds only plans it knows", () => {
    const plans = plansOf(todo(items("pending")));
    expect(applyPlan(plans, item("todos", { kind: "unknown" }))).toBe(plans);
    const reply = { ...item("todos"), type: "reply", text: "Hi" } as ThreadItem;
    expect(applyPlan(plans, reply)).toBe(plans);
  });
});

describe("the to-do bar", () => {
  it("counts what's done and names the item in progress", () => {
    const progress = todoProgress(
      items("completed", "completed", "pending", "in_progress", "pending"),
    );
    expect(progress.done).toBe(2);
    expect(progress.total).toBe(5);
    expect(progress.current?.text).toBe("Step 4");
    expect(todoSummary(progress)).toBe("2 of 5 done");
    // Nothing in progress: the next one to do.
    expect(todoProgress(items("completed", "pending")).current?.text).toBe(
      "Step 2",
    );
    expect(todoProgress(items("completed", "cancelled")).current).toBeNull();
  });

  it("stays while there's work left or the turn runs, and goes after", () => {
    const todo = (items: PlanItem[]) => ({ planId: "todos", items });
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
    threadId: "thread",
    ownerThreadId: null,
    detail: "# From the request",
  };

  it("go to the Plan tab only for a thread's own plan, outside side threads", () => {
    expect(isPlanTabRequest(request, false)).toBe(true);
    expect(isPlanTabRequest(request, true)).toBe(false);
    expect(
      isPlanTabRequest({ ...request, ownerThreadId: "parent" }, false),
    ).toBe(false);
    expect(isPlanTabRequest({ ...request, kind: "acp" }, false)).toBe(false);
  });

  it("show the agent's proposal, else the request's own text", () => {
    const plans = plansOf(proposal("# Plan", "pending"));
    expect(shownProposal(plans, request)?.text).toBe("# Plan");
    expect(shownProposal(NO_PLANS, request)).toEqual({
      planId: "",
      text: "# From the request",
      approval: "pending",
    });
    expect(shownProposal(NO_PLANS, null)).toBeNull();
    // Asked again about a plan it already sent: waiting again.
    const answered = plansOf(proposal("# P", "rejected"));
    expect(shownProposal(answered, request)?.approval).toBe("pending");
    expect(shownProposal(answered, null)?.approval).toBe("rejected");
  });
});
