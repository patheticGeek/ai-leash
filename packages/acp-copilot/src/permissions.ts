import type {
  PermissionAsk,
  PermissionDecision,
  PermissionLevel,
  ToolOutput,
} from "@ai-leash/acp-core";
import type {
  PermissionHandler,
  PermissionRequest,
  PermissionRequestResult,
} from "@microsoft/copilot-sdk";
import { shortPath } from "./tools.js";

/** The handler's second argument (the SDK doesn't export its type by name). */
export type PermissionInvocation = Parameters<PermissionHandler>[1];

/** Copilot's permission mode for each of our levels (the plan's table, Q9). */
export const COPILOT_MODE = {
  "ask-first": "manual",
  "auto-review": "assisted",
  "full-access": "allow-all",
} as const satisfies Record<PermissionLevel, string>;

/**
 * Auto-review on Copilot: `assisted` mode runs a judge on every request that
 * needs approval but never approves by itself (verified in
 * `copilot-interactions.md`), so the adapter approves when the judge says
 * `approve` and asks the user otherwise.
 */
export function judgeApproves(inv: PermissionInvocation): boolean {
  const a = inv.assistedApprovalAssessment;
  return a?.status === "completed" && a.recommendation === "approve";
}

/** Before/after text of a write, kept for the call's final diff. */
export type FileTexts = {
  path: string;
  oldText: string | null;
  newText: string;
}[];

/** A Copilot permission request as a question for the user. */
export interface CopilotAsk {
  ask: PermissionAsk;
  /** The SDK result for each answer. */
  result(decision: PermissionDecision): PermissionRequestResult;
  /** Full before/after text, when the request carried it (writes). */
  files?: FileTexts;
}

const REJECT: PermissionRequestResult = { kind: "reject" };

export function toAsk(
  req: PermissionRequest,
  inv: PermissionInvocation,
  cwd: string,
): CopilotAsk {
  const rel = (p: string) => shortPath(p, cwd);
  // Shown when the judge ran but wants a human (Auto-review) or as context.
  const assessment = inv.assistedApprovalAssessment;
  const judged =
    assessment?.status === "completed" && assessment.rationale
      ? `Safety check: ${assessment.rationale}`
      : undefined;
  const description = joinLines(inv.commandSummary, judged);
  const base = {
    ...(description ? { description } : {}),
    ...(req.toolCallId ? { toolCallId: req.toolCallId } : {}),
  };
  const simple = (allow: PermissionRequestResult) => (d: PermissionDecision) =>
    d === "allow_once"
      ? { kind: "approve-once" as const }
      : d === "allow_always"
        ? allow
        : REJECT;

  switch (req.kind) {
    case "shell": {
      // `promptRequest` is the SDK's own view of what may be remembered; the
      // raw request's `canOfferSessionApproval` disagrees for redirections.
      const pr = inv.promptRequest;
      const ids =
        pr?.kind === "commands" && pr.canOfferSessionApproval
          ? pr.commandIdentifiers
          : [];
      const segment = req.commandSegments?.[0] as
        | { workingDirectory?: string }
        | undefined;
      return {
        ask: {
          ...base,
          title: req.intention || `Run \`${req.fullCommandText}\``,
          ...(req.warning
            ? { description: joinLines(req.warning, description) }
            : {}),
          subject: {
            type: "command",
            command: req.fullCommandText,
            cwd:
              req.resolvedWorkingDirectory ?? segment?.workingDirectory ?? cwd,
          },
          ...(ids.length
            ? {
                allowAlwaysLabel: `Always allow ${ids.map((i: string) => `\`${i}\``).join(", ")} in this thread`,
              }
            : {}),
        },
        result: simple({
          kind: "approve-for-session",
          approval: { kind: "commands", commandIdentifiers: ids },
        }),
      };
    }
    case "write": {
      const first = req.fileEdits?.[0];
      const isNew = first ? !first.before : false;
      const files: FileTexts = (req.fileEdits ?? []).map((e) => ({
        path: e.after?.path ?? e.before?.path ?? req.fileName,
        oldText: e.before?.content ?? null,
        newText: e.after?.content ?? "",
      }));
      const output: ToolOutput[] = [
        {
          type: "diff",
          changes: [
            { path: req.fileName, operation: isNew ? "add" : "modify" },
          ],
          ...(req.diff ? { patch: req.diff } : {}),
          ...(files.length ? { files } : {}),
        },
      ];
      return {
        ask: {
          ...base,
          title: `${req.intention}: ${rel(req.fileName)}`,
          subject: {
            type: "tool_call",
            title: `${isNew ? "Create" : "Edit"} ${rel(req.fileName)}`,
            kind: "edit",
            locations: [req.fileName],
            output,
          },
          ...(req.canOfferSessionApproval
            ? { allowAlwaysLabel: "Always allow file edits in this thread" }
            : {}),
        },
        result: simple({
          kind: "approve-for-session",
          approval: { kind: "write" },
        }),
        files,
      };
    }
    case "read":
      return {
        ask: {
          ...base,
          title: req.intention || `Read ${rel(req.path)}`,
          subject: {
            type: "tool_call",
            title: `Read ${rel(req.path)}`,
            kind: "read",
            locations: [req.path],
          },
        },
        result: simple(REJECT),
      };
    case "url": {
      const host = hostOf(req.url);
      return {
        ask: {
          ...base,
          title: `Fetch ${req.url}`,
          ...(req.intention
            ? { description: joinLines(req.intention, description) }
            : {}),
          subject: {
            type: "tool_call",
            title: `Fetch ${req.url}`,
            kind: "fetch",
            rawInput: { url: req.url },
          },
          ...(host
            ? { allowAlwaysLabel: `Always allow ${host} in this thread` }
            : {}),
        },
        result: simple(
          host ? { kind: "approve-for-session", domain: host } : REJECT,
        ),
      };
    }
    case "mcp": {
      const title = `${req.serverDisplayName ?? req.serverName}: ${req.toolTitle || req.toolName}`;
      return {
        ask: {
          ...base,
          title,
          subject: {
            type: "tool_call",
            title,
            kind: "other",
            ...(req.args !== undefined ? { rawInput: req.args } : {}),
          },
        },
        result: simple(REJECT),
      };
    }
    default: {
      // Kinds not probed yet (custom tools, hooks, extensions, memory, …):
      // ask with what the request says about itself, never remember it.
      const r = req as { kind: string; intention?: string; toolName?: string };
      const title = r.intention || r.toolName || `Allow ${r.kind}?`;
      return {
        ask: {
          ...base,
          title,
          subject: { type: "tool_call", title, kind: "other", rawInput: req },
        },
        result: simple(REJECT),
      };
    }
  }
}

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname || undefined;
  } catch {
    return undefined;
  }
}

function joinLines(...parts: (string | undefined)[]): string | undefined {
  const text = parts.filter(Boolean).join("\n");
  return text || undefined;
}
