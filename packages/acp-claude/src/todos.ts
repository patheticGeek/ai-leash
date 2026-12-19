import { type PlanEntry, TODO_PRIORITY } from "@ai-leash/acp-core";

type Status = PlanEntry["status"];

/** What a finished task-tool call says (`sdk-tools.d.ts`). */
export interface TaskCall {
  name: string;
  /** The call's input (`TaskCreateInput`, `TaskUpdateInput`, …). */
  input: unknown;
  /** The `tool_result` text ("Task #1 created successfully: …"). */
  text: string;
  /** The message's `tool_use_result` (`TaskCreateOutput`, …), if known. */
  structured?: unknown;
}

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" ? (v as Record<string, unknown>) : {};
const strOf = (v: unknown): string | undefined =>
  typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined;
const statusOf = (v: unknown): Status | undefined =>
  v === "pending" || v === "in_progress" || v === "completed" ? v : undefined;

/**
 * Claude Code's task list as the to-do plan, rebuilt from the task tools'
 * results (they hold only deltas: `TaskCreate` adds one, `TaskUpdate`
 * changes one by id, `TaskList` is the whole list). Probed on 2.1.352:
 * `TaskCreate` → `{task: {id, subject}}`, "Task #1 created successfully:
 * …"; `TaskUpdate` → `{success, taskId, statusChange}`; `TaskList` →
 * `{tasks: [{id, subject, status}]}`.
 */
export class TaskList {
  private readonly tasks = new Map<
    string,
    { subject: string; status: Status }
  >();

  /** Applies a successful call; true when the list changed. */
  apply(call: TaskCall): boolean {
    const input = obj(call.input);
    const out = obj(call.structured);
    switch (call.name) {
      case "TaskCreate": {
        const task = obj(out.task);
        const id = strOf(task.id) ?? /#(\w+)/.exec(call.text)?.[1];
        const subject = strOf(task.subject) ?? strOf(input.subject);
        if (!id || !subject) return false;
        this.tasks.set(id, { subject, status: "pending" });
        return true;
      }
      case "TaskUpdate": {
        if (out.success === false) return false;
        const id = strOf(input.taskId) ?? strOf(out.taskId);
        const task = id ? this.tasks.get(id) : undefined;
        if (!id || !task) return false;
        if (input.status === "deleted") return this.tasks.delete(id);
        const status = statusOf(input.status);
        const subject = strOf(input.subject);
        if (status) task.status = status;
        if (subject) task.subject = subject;
        return Boolean(status || subject);
      }
      case "TaskList": {
        if (!Array.isArray(out.tasks)) return false;
        this.tasks.clear();
        for (const t of out.tasks) {
          const x = obj(t);
          const id = strOf(x.id);
          const subject = strOf(x.subject);
          if (id && subject)
            this.tasks.set(id, {
              subject,
              status: statusOf(x.status) ?? "pending",
            });
        }
        return true;
      }
    }
    return false;
  }

  /** The list as plan entries, in the order the tasks were added. */
  entries(): PlanEntry[] {
    return [...this.tasks.values()].map((t) => ({
      content: t.subject,
      status: t.status,
      priority: TODO_PRIORITY,
    }));
  }
}
