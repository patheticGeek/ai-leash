import { isAbsolute, relative, resolve } from "node:path";
import {
  commandTitle,
  type ToolKind,
  type ToolOutput,
} from "@ai-leash/acp-core";
import { createTwoFilesPatch } from "diff";

/**
 * Claude Code's task tools: its to-do list since `TodoWrite` was replaced
 * (2.1.x: asking for `TodoWrite` gets these). They aren't in the default
 * tool set, only when named in `allowedTools` (probed on 2.1.352), so the
 * engine always names them. `TaskCreate` adds a task, `TaskUpdate` changes
 * or deletes one by id, `TaskList`/`TaskGet` read the list
 * (`sdk-tools.d.ts`).
 */
export const TASK_TOOLS: readonly string[] = [
  "TaskCreate",
  "TaskUpdate",
  "TaskList",
  "TaskGet",
];

/**
 * The root agent's tools that are the plan rather than steps of the work:
 * the to-do list (`TODO_PLAN_ID`: `TodoWrite` on older Claude Code, the
 * `TASK_TOOLS` now) and `ExitPlanMode` (the plan-mode proposal,
 * `PROPOSAL_PLAN_ID`, approved through a permission request). Their calls
 * are never shown as tool calls.
 */
export const PLAN_TOOLS: ReadonlySet<string> = new Set([
  "TodoWrite",
  ...TASK_TOOLS,
  "ExitPlanMode",
]);

/** The to-do list's plan id: each change sends the whole list again. */
export const TODO_PLAN_ID = "todos";

/** The plan-mode proposal's plan id: each `ExitPlanMode` replaces it. */
export const PROPOSAL_PLAN_ID = "plan";

/** The client's own file tools (`clientProvides: ["fileEdits"]`). */
export const EDIT_FILES_TOOL = "mcp__ai-leash__edit_files";
export const EXPLORE_TOOL = "mcp__ai-leash__explore";

/**
 * Whether an `edit_files` call names only files inside the folder, none of
 * them in or itself something hidden (`.git`, `.claude`, `.envrc`).
 */
export function editsPlainFiles(input: unknown): boolean {
  const paths = listOf(input, "edits").map((edit) => str(edit, "path"));
  return (
    paths.length > 0 &&
    paths.every(
      (path) =>
        path !== undefined &&
        !isAbsolute(path) &&
        path
          .split(/[\\/]/)
          .every((part) => part === "." || !part.startsWith(".")),
    )
  );
}

export interface ToolDescription {
  title: string;
  kind: ToolKind;
  locations?: string[];
}

type Input = Record<string, unknown>;

const str = (input: Input, k: string) =>
  typeof input[k] === "string" ? (input[k] as string) : undefined;

function listOf(input: unknown, k: string): Input[] {
  const list = (input as Input | null | undefined)?.[k];
  return Array.isArray(list)
    ? list.filter((item): item is Input => !!item && typeof item === "object")
    : [];
}

function describeEdits(input: Input, cwd: string): ToolDescription {
  const paths = listOf(input, "edits").flatMap((e) => str(e, "path") ?? []);
  const files = [...new Set(paths)];
  return {
    title:
      files.length === 1
        ? `Edit ${shortPath(files[0] as string, cwd)}`
        : files.length
          ? `Edit ${files.length} files`
          : "Edit files",
    kind: "edit",
    locations: files.map((path) => resolve(cwd, path)),
  };
}

/** One request by what it does, several by how many there are of each. */
function describeExplore(input: Input): ToolDescription {
  const requests = listOf(input, "requests");
  const of = (action: string) => requests.filter((r) => r.action === action);
  const reads = of("read").flatMap((r) => r.paths ?? r.path ?? []);
  const searches = of("search");
  const kind = reads.length && requests.length === of("read").length;
  const count = (n: number, one: string, many: string) =>
    n ? [`${n} ${n === 1 ? one : many}`] : [];
  const parts = [
    ...count(searches.length, "search", "searches"),
    ...count(reads.length, "file", "files"),
    ...count(of("list").length, "list", "lists"),
  ];
  const only = requests.length === 1;
  return {
    title:
      only && reads.length === 1
        ? `Read ${reads[0]}`
        : only && searches[0]
          ? `Search for \`${str(searches[0], "pattern") ?? ""}\``
          : parts.length
            ? `Explore: ${parts.join(", ")}`
            : "Explore",
    kind: kind ? "read" : "search",
  };
}

/** `mcp__<server>__<tool>`: Claude Code's name for an MCP server's tool. */
export function mcpName(
  name: string,
): { server: string; tool: string } | undefined {
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  return m?.[1] && m[2] ? { server: m[1], tool: m[2] } : undefined;
}

/**
 * A human title for a Claude Code tool call, from its name and input, in
 * the same words as Copilot's adapter ("Read a.ts", "Fetch <url>"; a
 * command's is `commandTitle`). Tools seen in the SDK probes
 * (`runs/claude-*`) and those whose input `sdk-tools.d.ts` types get a tailored title; any other falls back
 * to the model's `description` input, then the tool's name.
 */
export function describeTool(
  name: string,
  rawInput: unknown,
  cwd: string,
): ToolDescription {
  const input =
    rawInput && typeof rawInput === "object" ? (rawInput as Input) : {};
  const rel = (p: string) => shortPath(p, cwd);
  if (name === EDIT_FILES_TOOL) return describeEdits(input, cwd);
  if (name === EXPLORE_TOOL) return describeExplore(input);
  const mcp = mcpName(name);
  if (mcp) return { title: `${mcp.server}: ${mcp.tool}`, kind: "other" };

  switch (name) {
    case "Bash": {
      const command = str(input, "command");
      if (command)
        return {
          title: `${commandTitle(input.description)}${input.run_in_background ? " (in the background)" : ""}`,
          kind: "execute",
        };
      break;
    }
    case "Read": {
      const path = str(input, "file_path");
      if (path)
        return { title: `Read ${rel(path)}`, kind: "read", locations: [path] };
      break;
    }
    case "Write": {
      const path = str(input, "file_path");
      if (path)
        return { title: `Write ${rel(path)}`, kind: "edit", locations: [path] };
      break;
    }
    case "Edit": {
      const path = str(input, "file_path");
      if (path)
        return { title: `Edit ${rel(path)}`, kind: "edit", locations: [path] };
      break;
    }
    case "NotebookEdit": {
      const path = str(input, "notebook_path");
      if (path)
        return { title: `Edit ${rel(path)}`, kind: "edit", locations: [path] };
      break;
    }
    case "Glob": {
      const pattern = str(input, "pattern");
      if (pattern) return { title: `Find \`${pattern}\``, kind: "search" };
      break;
    }
    case "Grep": {
      const pattern = str(input, "pattern");
      if (pattern)
        return { title: `Search for \`${pattern}\``, kind: "search" };
      break;
    }
    case "WebFetch": {
      const url = str(input, "url");
      if (url) return { title: `Fetch ${url}`, kind: "fetch" };
      break;
    }
    case "WebSearch": {
      const query = str(input, "query");
      if (query)
        return { title: `Search the web for "${query}"`, kind: "fetch" };
      break;
    }
    // A sub-agent: its own work arrives as `subagent_update` and a child
    // session; this row is the spawning call.
    case "Agent":
    case "Task": {
      const description = str(input, "description");
      return {
        title: description
          ? `Delegate: ${description}`
          : "Delegate to a sub-agent",
        kind: "other",
      };
    }
    case "Skill": {
      const skill = str(input, "skill");
      if (skill) return { title: `Use the ${skill} skill`, kind: "other" };
      break;
    }
    // Claude Code loads deferred tools (MCP tools among them) with this
    // before calling them (`claude-config.md` §4).
    case "ToolSearch": {
      const query = str(input, "query");
      const names = query?.startsWith("select:")
        ? query.slice("select:".length)
        : undefined;
      return {
        title: names ? `Load ${names.split(",").join(", ")}` : "Find tools",
        kind: "search",
      };
    }
    // A sub-agent's own to-do list (the root agent's is the plan).
    case "TodoWrite":
    case "TaskUpdate":
      return { title: "Update the to-do list", kind: "think" };
    case "TaskCreate": {
      const subject = str(input, "subject");
      return {
        title: subject ? `Add to the to-do list: ${subject}` : "Add a to-do",
        kind: "think",
      };
    }
    case "TaskList":
    case "TaskGet":
      return { title: "Read the to-do list", kind: "think" };
    // The question itself arrives as an `elicitation/create` form.
    case "AskUserQuestion":
      return { title: "Ask you a question", kind: "other" };
    // A sub-agent's; the root agent's is the plan (`PLAN_TOOLS`).
    case "ExitPlanMode":
      return { title: "Present the plan", kind: "switch_mode" };
    case "EnterPlanMode":
      return { title: "Switch to plan mode", kind: "switch_mode" };
    case "TaskStop": {
      const id = str(input, "task_id") ?? str(input, "shell_id");
      return {
        title: id ? `Stop background task ${id}` : "Stop a background task",
        kind: "execute",
      };
    }
    case "Monitor": {
      const description = str(input, "description");
      if (description)
        return { title: `Watch: ${description}`, kind: "execute" };
      break;
    }
  }
  return { title: str(input, "description") ?? name, kind: "other" };
}

/** A `structuredPatch` hunk from Claude Code's Write/Edit results. */
interface Hunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

/** A git-style unified patch from Claude Code's hunks. */
export function patchFromHunks(
  path: string,
  hunks: readonly Hunk[],
  cwd: string,
  isNew: boolean,
): string {
  const rel = shortPath(path, cwd);
  const head = [
    `diff --git a/${rel} b/${rel}`,
    ...(isNew ? ["new file mode 100644"] : []),
    `--- ${isNew ? "/dev/null" : `a/${rel}`}`,
    `+++ b/${rel}`,
  ];
  const body = hunks.flatMap((h) => [
    `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`,
    ...h.lines,
  ]);
  return [...head, ...body].join("\n");
}

/** A git-style unified patch between two texts (`null`: the file is new). */
export function patchBetween(
  path: string,
  oldText: string | null,
  newText: string,
  cwd: string,
): string {
  const rel = shortPath(path, cwd);
  const patch = createTwoFilesPatch(
    oldText === null ? "/dev/null" : `a/${rel}`,
    `b/${rel}`,
    oldText ?? "",
    newText,
    undefined,
    undefined,
    { context: 3 },
  );
  // `createTwoFilesPatch` starts with an `===` banner line; git's starts
  // with `diff --git`.
  const lines = patch.split("\n");
  const from = lines.findIndex((l) => l.startsWith("--- "));
  return [
    `diff --git a/${rel} b/${rel}`,
    ...(oldText === null ? ["new file mode 100644"] : []),
    ...lines.slice(from < 0 ? 0 : from),
  ]
    .join("\n")
    .trimEnd();
}

/** What a finished call's `tool_result` block and `tool_use_result` say. */
export interface ToolResult {
  /** The block's `content`: a string, or text/image/reference blocks. */
  content: unknown;
  isError: boolean;
  /** The SDK message's `tool_use_result` (the tool's structured output). */
  structured: unknown;
}

/** The text of a `tool_result` block's content. */
export function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((b) => {
      const block = b as { type?: string; text?: string; tool_name?: string };
      if (block.type === "text") return block.text ?? "";
      if (block.type === "tool_reference") return block.tool_name ?? "";
      if (block.type === "image") return "[image]";
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

/**
 * A finished call's result, as shown: the error, the diff, what a shell
 * printed, the file text, or the text the model got.
 */
export function toolOutput(
  name: string,
  rawInput: unknown,
  result: ToolResult,
  cwd: string,
): ToolOutput[] {
  const text = resultText(result.content);
  if (result.isError) return [{ type: "text", text: stripToolError(text) }];
  const s =
    result.structured && typeof result.structured === "object"
      ? (result.structured as Record<string, unknown>)
      : undefined;
  const input =
    rawInput && typeof rawInput === "object" ? (rawInput as Input) : {};
  if ((name === "Write" || name === "Edit") && s) {
    const path =
      (typeof s.filePath === "string" ? s.filePath : undefined) ??
      str(input, "file_path");
    if (path) {
      const original =
        typeof s.originalFile === "string" ? s.originalFile : null;
      const isNew =
        name === "Write" && (s.type === "create" || original === null);
      const newText =
        name === "Write"
          ? (str(s, "content") ?? str(input, "content") ?? "")
          : original !== null
            ? applyEdit(original, s)
            : undefined;
      const hunks = Array.isArray(s.structuredPatch)
        ? (s.structuredPatch as Hunk[])
        : [];
      const patch = hunks.length
        ? patchFromHunks(path, hunks, cwd, isNew)
        : newText !== undefined
          ? patchBetween(path, isNew ? null : original, newText, cwd)
          : undefined;
      return [
        {
          type: "diff",
          changes: [{ path, operation: isNew ? "add" : "modify" }],
          ...(patch ? { patch } : {}),
          ...(newText !== undefined
            ? {
                files: [{ path, oldText: isNew ? null : original, newText }],
              }
            : {}),
        },
      ];
    }
  }
  if (name === "Bash" && s && typeof s.stdout === "string") {
    const printed = [s.stdout, typeof s.stderr === "string" ? s.stderr : ""]
      .filter(Boolean)
      .join("\n");
    if (printed) return [{ type: "text", text: printed }];
    if (typeof s.backgroundTaskId === "string")
      return [{ type: "text", text: text || "Running in the background" }];
  }
  if (name === "Read" && s) {
    const file = s.file as { content?: unknown } | undefined;
    if (typeof file?.content === "string")
      return [{ type: "text", text: file.content }];
  }
  return text ? [{ type: "text", text }] : [];
}

/** Edit's new text: its `oldString` replaced (once, or all) in the original. */
function applyEdit(
  original: string,
  s: Record<string, unknown>,
): string | undefined {
  const from = typeof s.oldString === "string" ? s.oldString : undefined;
  const to = typeof s.newString === "string" ? s.newString : undefined;
  if (from === undefined || to === undefined || !original.includes(from))
    return undefined;
  return s.replaceAll === true
    ? original.split(from).join(to)
    : original.replace(from, () => to);
}

/** Claude Code wraps tool errors for the model in `<tool_use_error>`. */
function stripToolError(text: string): string {
  const m = /^<tool_use_error>([\s\S]*)<\/tool_use_error>$/.exec(text.trim());
  return (m?.[1] ?? text).trim() || "Failed";
}

/** A path relative to the session's folder when it's inside it. */
export function shortPath(path: string, cwd: string): string {
  if (!isAbsolute(path)) return path;
  const r = relative(cwd, path);
  return r && !r.startsWith("..") && !isAbsolute(r) ? r : path;
}
