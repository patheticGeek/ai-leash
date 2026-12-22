import type { LeashEvent, PromptPart, SlashCommand } from "@ai-leash/acp-core";

/**
 * Copilot's slash commands. `session.send()` never runs one: a prompt
 * `/list-dirs` goes to the model as text (probed,
 * `playground/sdk-probes/findings/copilot-commands.md`). The runtime lists
 * them with `rpc.commands.list` and runs one with `rpc.commands.invoke`,
 * whose result is one of eight kinds the host carries out. The shapes
 * below are `@microsoft/copilot-sdk` 2.0.15's (`dist/generated/rpc.d.ts`:
 * `SlashCommandInfo`, `SlashCommandInvocationResult`), which the package
 * doesn't export.
 */

/** One command `rpc.commands.list` returns (`SlashCommandInfo`). */
export interface CommandInfo {
  /** Without the leading slash. */
  name: string;
  description: string;
  kind: "builtin" | "skill" | "client";
  aliases?: string[];
  input?: { hint: string; required?: boolean };
  allowDuringAgentExecution: boolean;
  availableAtSessionStart?: boolean;
  experimental?: boolean;
}

/** `rpc.commands.invoke`'s result (`SlashCommandInvocationResult`). */
export type CommandResult =
  | {
      kind: "text";
      text: string;
      markdown?: boolean;
      preserveAnsi?: boolean;
      runtimeSettingsChanged?: boolean;
    }
  | {
      kind: "agent-prompt";
      prompt: string;
      displayPrompt: string;
      mode?: string;
      notice?: string;
      runtimeSettingsChanged?: boolean;
    }
  | {
      kind: "completed";
      message?: string;
      mode?: string;
      runtimeSettingsChanged?: boolean;
    }
  | {
      kind: "select-subcommand";
      command: string;
      title: string;
      options: { name: string; description: string; group?: string }[];
      runtimeSettingsChanged?: boolean;
    }
  | {
      kind: "add-timeline-entry";
      entry: {
        type: string;
        text: string;
        url?: string;
        remediation?: string;
      };
      prefillInput?: string;
      runtimeSettingsChanged?: boolean;
    }
  | {
      kind: "show-dialog";
      dialog: { kind: string; modelToEnable?: string };
      runtimeSettingsChanged?: boolean;
    }
  | {
      kind: "set-model";
      model: string;
      reasoningEffort?: string;
      warning?: string;
      runtimeSettingsChanged?: boolean;
    }
  | {
      kind: "set-plan-model";
      planModel?: string;
      message: string;
      runtimeSettingsChanged?: boolean;
    };

/**
 * Copilot's built-in commands AI Leash doesn't offer, with why. Each one
 * either takes over something AI Leash owns for every agent, or needs the
 * Copilot terminal. Typed anyway, `/name` goes to the model as text, so
 * none of them runs (see above). Listed by canonical name; aliases (`yolo`,
 * `models`, `goal`, `cd`, `loop`) follow their command.
 */
export const EXCLUDED_COMMANDS: ReadonlyMap<string, string> = new Map([
  [
    "allow-all",
    "Permissions are AI Leash's permission level, one option for every agent (PLAN.md Q9); this would switch Copilot to allow-all behind it",
  ],
  [
    "permissions",
    "The permission level is AI Leash's option (Q9), not Copilot's own modes",
  ],
  [
    "reset-allowed-tools",
    "Clears Copilot's approvals and turns allow-all off behind AI Leash's permission level",
  ],
  [
    "add-dir",
    "Grants file access outside the thread's folder, a permission AI Leash asks for itself",
  ],
  [
    "model",
    "The thread bar's model picker sets the model; Copilot's `/model` opens its terminal picker or writes Copilot's own settings",
  ],
  [
    "autopilot",
    "Autopilot is an adapter setting, off by default (Wave 6); this would turn it on for the session",
  ],
  [
    "memory",
    "AI Leash's memory only (PLAN.md Q12): Copilot's memory stays off, and `/memory on` would turn its cloud memory on",
  ],
  [
    "subconscious",
    "Stores session learnings in Copilot's memory, which stays off (Q12)",
  ],
  [
    "cwd",
    "The thread's folder (or its worktree) is AI Leash's; moving Copilot elsewhere would leave the thread pointing at the old one",
  ],
  [
    "rename",
    "AI Leash names the thread; Copilot's own session name isn't shown",
  ],
  [
    "every",
    "Schedules prompts Copilot runs by itself later; the adapter only shows turns the user started, so those would run unseen",
  ],
  ["after", "Schedules a prompt Copilot runs by itself later (see `every`)"],
  [
    "remote",
    "Lets GitHub's web and mobile apps steer the session, around AI Leash",
  ],
]);

/** Whether `c` (or one of its aliases) is excluded. */
function excluded(c: CommandInfo): boolean {
  return (
    EXCLUDED_COMMANDS.has(c.name) ||
    (c.aliases ?? []).some((a) => EXCLUDED_COMMANDS.has(a))
  );
}

/** The commands the session offers: Copilot's list without the excluded ones. */
export function offeredCommands(list: readonly CommandInfo[]): CommandInfo[] {
  const seen = new Set<string>();
  return list.filter((c) => {
    // ACP command names can't hold whitespace.
    if (excluded(c) || /\s/.test(c.name) || seen.has(c.name)) return false;
    seen.add(c.name);
    return true;
  });
}

/** As ACP `available_commands_update` entries. */
export function toSlashCommands(list: readonly CommandInfo[]): SlashCommand[] {
  return list.map((c) => ({
    name: c.name,
    description: c.description,
    ...(c.input?.hint ? { hint: c.input.hint } : {}),
  }));
}

/**
 * The offered command a prompt runs, with what follows its name: a prompt
 * of text only whose first word is `/name` (or an alias), matched without
 * case as Copilot does. Anything else is a prompt for the model.
 */
export function commandOf(
  parts: readonly PromptPart[],
  offered: readonly CommandInfo[],
): { command: CommandInfo; input: string } | undefined {
  if (!parts.length || parts.some((p) => p.type !== "text")) return undefined;
  const text = parts
    .map((p) => (p as { text: string }).text)
    .join("")
    .trimStart();
  const m = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text);
  if (!m) return undefined;
  const name = m[1].toLowerCase();
  const command = offered.find(
    (c) =>
      c.name.toLowerCase() === name ||
      (c.aliases ?? []).some((a) => a.toLowerCase() === name),
  );
  if (!command) return undefined;
  return { command, input: (m[2] ?? "").trim() };
}

/** Escape sequences (colours, cursor moves): AI Leash shows Markdown, not a terminal. */
const ANSI = new RegExp(
  `${String.fromCharCode(27)}\\[[0-?]*[ -/]*[@-~]|${String.fromCharCode(27)}\\][^${String.fromCharCode(7)}]*(?:${String.fromCharCode(7)}|${String.fromCharCode(27)}\\\\)`,
  "g",
);

export function stripAnsi(text: string): string {
  return text.replace(ANSI, "");
}

/** `text` in a code block whose fence its own backticks can't close. */
export function codeBlock(text: string): string {
  const longest = Math.max(
    2,
    ...[...text.matchAll(/`+/g)].map((m) => m[0].length),
  );
  const fence = "`".repeat(longest + 1);
  return `${fence}\n${text}\n${fence}`;
}

/**
 * A `text` result as reply Markdown: Markdown as it is; terminal text (the
 * runtime's tables and lists, laid out with spaces and line breaks) in a
 * code block, so its layout survives.
 */
export function replyText(r: Extract<CommandResult, { kind: "text" }>): string {
  const text = stripAnsi(r.text).trimEnd();
  return r.markdown ? text : codeBlock(text);
}

/** A `select-subcommand` result as a reply: each choice as the command to type. */
export function subcommandList(
  r: Extract<CommandResult, { kind: "select-subcommand" }>,
): string {
  const lines = [`${r.title}: pick one by sending it as a command.`];
  let group: string | undefined;
  for (const o of r.options) {
    if (o.group && o.group !== group) {
      group = o.group;
      lines.push("", `${group}:`);
    }
    lines.push(`- \`/${r.command} ${o.name}\`: ${o.description}`);
  }
  return lines.join("\n");
}

/**
 * The notice for a result kind that asks for interface AI Leash doesn't
 * have: Copilot's own dialogs (`show-dialog`) and timeline entries
 * (`add-timeline-entry`), said in words instead of dropped.
 */
export function resultNotice(
  name: string,
  r: Extract<CommandResult, { kind: "show-dialog" | "add-timeline-entry" }>,
): Extract<LeashEvent, { type: "notice" }> {
  if (r.kind === "show-dialog")
    return {
      type: "notice",
      severity: "warning",
      title: `/${name} opens Copilot's ${r.dialog.kind} dialog, which AI Leash doesn't have`,
      ...(r.dialog.kind === "model-picker"
        ? { description: "Pick the model in the thread bar instead." }
        : {}),
      meta: { category: "command", command: name, result: r.kind },
    };
  const e = r.entry;
  const severity =
    e.type === "error" ? "error" : e.type === "warning" ? "warning" : "info";
  const details = [
    e.url,
    e.remediation ? `What to do: ${e.remediation.replace(/_/g, " ")}` : "",
    r.prefillInput ? `Copilot suggests sending: ${r.prefillInput}` : "",
  ].filter(Boolean);
  return {
    type: "notice",
    severity,
    title: stripAnsi(e.text),
    ...(details.length ? { description: details.join("\n\n") } : {}),
    meta: { category: "command", command: name, result: r.kind },
  };
}
