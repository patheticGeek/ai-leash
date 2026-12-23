import { isAbsolute, relative } from "node:path";
import {
  type PlanEntry,
  TODO_PRIORITY,
  type ToolKind,
} from "@ai-leash/acp-core";

/** The fields of `tool.execution_start` the titles are built from. */
export interface ToolStart {
  toolCallId: string;
  toolName: string;
  arguments?: unknown;
  toolTitle?: string;
  mcpServerName?: string;
  mcpToolName?: string;
}

export interface ToolDescription {
  title: string;
  kind: ToolKind;
  locations?: string[];
}

/**
 * Copilot's turn-end marker (autopilot's `task_complete`). It isn't a step of
 * the work, so it never becomes a tool call. Its summary may also arrive as
 * an `assistant.message`; when none said it (newer Copilot sends that
 * message empty), the engine sends the summary as the reply. (`copilot
 * --acp` sends it as a bare "Task completion" call, which
 * `acp/mapping.rs` has to drop.)
 */
export const TURN_END_TOOLS = new Set(["task_complete"]);

/**
 * The root agent's tools that are the plan rather than steps of the work:
 * `update_todo` (the to-do list, `TODO_PLAN_ID`) and `exit_plan_mode` (the
 * plan-mode proposal, `PROPOSAL_PLAN_ID`, approved through a permission
 * request). Their calls are never shown as tool calls.
 */
export const PLAN_TOOLS: ReadonlySet<string> = new Set([
  "update_todo",
  "exit_plan_mode",
]);

/** The to-do list's plan id: each change sends the whole list again. */
export const TODO_PLAN_ID = "todos";

/** The plan-mode proposal's plan id: each request replaces it. */
export const PROPOSAL_PLAN_ID = "plan";

/**
 * `update_todo`'s list as plan entries. Its one argument, `todos`, is "a
 * markdown checklist of TODO items showing completed and pending tasks"
 * (the SDK's builtin tool descriptor, `rpc.tools.getBuiltinDescriptors`),
 * so `- [x]` is completed and `- [ ]` pending; Markdown has no in-progress
 * mark. Lines that aren't checklist items (headings, notes) are left out.
 */
export function todoEntries(markdown: string): PlanEntry[] {
  const out: PlanEntry[] = [];
  for (const m of markdown.matchAll(
    /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[([ xX])\][ \t]+(.+?)[ \t]*$/gm,
  )) {
    out.push({
      content: m[2] ?? "",
      status: m[1] === " " ? "pending" : "completed",
      priority: TODO_PRIORITY,
    });
  }
  return out;
}

/** A row of the session database's `todos` table (`PlanSqlTodosRow`). */
export interface SqlTodo {
  id?: string;
  title?: string;
  status?: string;
}

/**
 * The session database's to-dos as plan entries. Copilot now keeps its
 * to-do list in a `todos` table it writes with the `sql` tool
 * (`update_todo` is no longer offered to the model, seen live on 2.0.15),
 * and signals each write with `session.todos_changed`; the rows come from
 * `rpc.plan.readSqlTodos()` (`copilot-interactions.md` §4). The table's
 * status is free text: the agent writes `pending` and `done`, so the
 * common spellings are mapped and anything else is pending.
 */
export function sqlTodoEntries(rows: readonly SqlTodo[]): PlanEntry[] {
  return rows.flatMap((r): PlanEntry[] => {
    const content = r.title?.trim() || r.id?.trim();
    if (!content) return [];
    return [{ content, status: sqlStatus(r.status), priority: TODO_PRIORITY }];
  });
}

function sqlStatus(status: string | undefined): PlanEntry["status"] {
  switch (
    status
      ?.trim()
      .toLowerCase()
      .replace(/[\s-]+/g, "_")
  ) {
    case "done":
    case "completed":
    case "complete":
    case "finished":
      return "completed";
    case "in_progress":
    case "active":
    case "doing":
    case "started":
      return "in_progress";
    case "cancelled":
    case "canceled":
    case "skipped":
      return "cancelled";
  }
  return "pending";
}

/**
 * Whether a `sql` call only touches the to-do tables (`todos`,
 * `todo_deps`): part of the to-do list, not a step of the work. Every
 * statement must read or write one of them.
 */
export function onlyTodoSql(query: unknown): boolean {
  if (typeof query !== "string") return false;
  const statements = query
    .split(";")
    .map((q) => q.trim())
    .filter(Boolean);
  return (
    statements.length > 0 &&
    statements.every((q) =>
      /^(?:insert\s+(?:or\s+\w+\s+)?into|update|delete\s+from|select\b[\s\S]*?\bfrom|replace\s+into)\s+["`]?todo(?:s|_deps)["`]?(?:\s|\(|$)/i.test(
        q,
      ),
    )
  );
}

/**
 * A human title for a Copilot tool call, from its name and arguments. The
 * SDK's own `toolTitle` is generic ("Running command", "Viewing file"), so
 * the title names the command, file or URL instead, like Claude Code's
 * adapter does. Only tools seen in the SDK probes get a tailored title;
 * any other falls back to the model's `description` argument, then the
 * SDK's title, then the tool's name.
 */
export function describeTool(start: ToolStart, cwd: string): ToolDescription {
  const args =
    start.arguments && typeof start.arguments === "object"
      ? (start.arguments as Record<string, unknown>)
      : {};
  const str = (k: string) =>
    typeof args[k] === "string" ? (args[k] as string) : undefined;
  const rel = (p: string) => shortPath(p, cwd);

  if (start.mcpServerName)
    return {
      title: `${start.mcpServerName}: ${start.mcpToolName ?? start.toolName}`,
      kind: "other",
    };

  switch (start.toolName) {
    case "bash": {
      const command = str("command");
      if (command) return { title: `\`${oneLine(command)}\``, kind: "execute" };
      break;
    }
    case "view": {
      const path = str("path");
      if (path)
        return { title: `Read ${rel(path)}`, kind: "read", locations: [path] };
      break;
    }
    // Claude models on Copilot write new files with `create` (seen live:
    // `{ path, file_text }`, SDK title "Creating file").
    case "create": {
      const path = str("path");
      if (path)
        return {
          title: `Create ${rel(path)}`,
          kind: "edit",
          locations: [path],
        };
      break;
    }
    case "apply_patch": {
      const patch =
        typeof start.arguments === "string" ? start.arguments : str("input");
      const files = patch ? patchFiles(patch) : [];
      if (files.length) {
        const verb = files.every((f) => f.op === "add")
          ? "Create"
          : files.every((f) => f.op === "delete")
            ? "Delete"
            : "Edit";
        return {
          title: `${verb} ${files.map((f) => rel(f.path)).join(", ")}`,
          kind: verb === "Delete" ? "delete" : "edit",
          locations: files.map((f) => f.path),
        };
      }
      break;
    }
    case "web_fetch": {
      const url = str("url");
      if (url) return { title: `Fetch ${url}`, kind: "fetch" };
      break;
    }
    case "glob": {
      const pattern = str("pattern");
      if (pattern) return { title: `Find \`${pattern}\``, kind: "search" };
      break;
    }
    // The question itself arrives as an `elicitation/create` form.
    case "ask_user":
      return { title: "Ask you a question", kind: "other" };
    // A sub-agent's; the root agent's are the plan (`PLAN_TOOLS`).
    case "exit_plan_mode":
      return { title: "Present the plan", kind: "switch_mode" };
    case "update_todo":
      return { title: "Update the to-do list", kind: "think" };
  }
  return {
    title: str("description") ?? start.toolTitle ?? start.toolName,
    kind: "other",
  };
}

/** The files an `apply_patch` input touches, from its `*** … File:` headers. */
export function patchFiles(
  patch: string,
): { path: string; op: "add" | "modify" | "delete" }[] {
  const out: { path: string; op: "add" | "modify" | "delete" }[] = [];
  for (const m of patch.matchAll(/^\*\*\* (Add|Update|Delete) File: (.+)$/gm)) {
    const op = m[1] === "Add" ? "add" : m[1] === "Delete" ? "delete" : "modify";
    out.push({ path: (m[2] ?? "").trim(), op });
  }
  return out;
}

/** A path relative to the session's folder when it's inside it. */
export function shortPath(path: string, cwd: string): string {
  if (!isAbsolute(path)) return path;
  const r = relative(cwd, path);
  return r && !r.startsWith("..") && !isAbsolute(r) ? r : path;
}

function oneLine(s: string): string {
  const line = s.split("\n")[0] ?? "";
  return line.length < s.length ? `${line} …` : line;
}
