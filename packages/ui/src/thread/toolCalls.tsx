import {
  isBrowserCall,
  isToolError,
  type PanelEntry,
  type QuestionCall,
  questionCall,
  type ToolEntry,
} from "@ai-leash/core/transcript";
import type { Plan } from "@ai-leash/core/types";
import type { ChatToolCallItem } from "@astryxdesign/core/Chat";
import { colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { Markdown } from "../primitives";
import {
  BrowserCallExtras,
  OpenPlanButton,
  PlanDetail,
  PreviewFileButton,
  QuestionDetail,
  ToolDetail,
} from "./ToolDetail";
import { argString } from "./toolArgs";

// How a transcript's thinking and tool entries become rows of Astryx's
// `ThreadToolCalls` (status icon, mono name, target, expandable detail). The
// grouping — which entries share one `ThreadToolCalls` — is
// `entryGrouping.ts`'s; this only decides what one row shows.

const styles = stylex.create({
  thought: {
    color: colorVars["--color-text-secondary"],
    fontStyle: "italic",
  },
});

function firstLine(text: string): string {
  return text.trim().split("\n")[0] ?? "";
}

// The argument a native tool is "about" — a path, a command, a query — so
// the row reads `read_file  src/App.tsx` rather than a JSON blob. An ACP
// agent's call says what it's about itself (its title and `locations`).
// Falls back to the whole arguments object on one line.
const TARGET_KEYS = [
  "path",
  "command",
  "pattern",
  "query",
  "url",
  // What a browser tool acts on, or presses.
  "element",
  "key",
  "description",
  "name",
];

// The row's target text is all it shows of a fallback JSON, so it's cut to
// this; and it's worked out once per arguments object (`targetCache`), not on
// every render of the row.
const TARGET_MAX = 200;
const targetCache = new WeakMap<object, string | undefined>();

// The files `edit_files` is given edits of.
function editedPaths(args: Record<string, unknown>): string[] {
  if (!Array.isArray(args.edits)) return [];
  const paths = args.edits.map((edit) => argString(edit, "path"));
  return [...new Set(paths.filter((path) => path !== undefined))];
}

function toolTarget(args: unknown): string | undefined {
  if (!args || typeof args !== "object") return jsonTarget(args);
  if (targetCache.has(args)) return targetCache.get(args);
  let target: string | undefined;
  if (!Array.isArray(args)) {
    const record = args as Record<string, unknown>;
    const edited = editedPaths(record);
    if (edited.length > 0) {
      target = edited.length === 1 ? edited[0] : `${edited.length} files`;
    }
    for (const key of TARGET_KEYS) {
      if (target) break;
      const value = record[key];
      if (typeof value === "string" && value.trim()) {
        target = firstLine(value);
        break;
      }
    }
  }
  target ??= jsonTarget(args);
  targetCache.set(args, target);
  return target;
}

function jsonTarget(args: unknown): string | undefined {
  const json = JSON.stringify(args);
  if (!json || json === "{}" || json === "null") return undefined;
  return json.length > TARGET_MAX ? `${json.slice(0, TARGET_MAX)}…` : json;
}

// The files a call is about: an ACP call's `locations`, a native tool's
// `path` argument.
function filesOf(entry: ToolEntry): string[] {
  if (entry.locations?.length) return entry.locations;
  const args = entry.args;
  if (!args || typeof args !== "object" || Array.isArray(args)) return [];
  const path = argString(args, "path");
  return path ? [path.trim()] : editedPaths(args as Record<string, unknown>);
}

// What the row shows after the name: the call's file, else its main
// argument; nothing when the name (an ACP agent's title, "Read src/a.rs")
// already says it.
function targetOf(entry: ToolEntry): string | undefined {
  const target = entry.locations?.[0] ?? toolTarget(entry.args);
  return target && entry.name.includes(target) ? undefined : target;
}

// The `.html`/`.htm` file a tool call wrote or read, if any — its row gets a
// Preview button.
function htmlFileOf(entry: ToolEntry): string | undefined {
  return filesOf(entry).find((file) => /\.html?$/i.test(file));
}

// A plan row's summary: how far a checklist is ("2 of 5 done") or where a
// proposal stands.
function planTarget(plan: Plan): string {
  if (plan.kind === "items") {
    const done = plan.items.filter((e) => e.status === "completed").length;
    return `${done} of ${plan.items.length} done`;
  }
  if (plan.kind !== "text") return "";
  if (plan.approval === "pending") return "Waiting for approval";
  if (plan.approval === "approved") return "Approved";
  if (plan.approval === "rejected") return "Rejected";
  return firstLine(plan.text);
}

// A question row's summary: the question, or how many when it's several.
function questionTarget({ questions }: QuestionCall): string {
  return questions.length === 1
    ? questions[0].question.replace(/\s+/g, " ")
    : `${questions.length} questions`;
}

// One thinking or tool entry as a `ThreadToolCalls` row.
export function toolCallFor(entry: PanelEntry): ChatToolCallItem | null {
  const key = entry.id;
  if (entry.kind === "thinking") {
    const thinking = !entry.done;
    return {
      key,
      name: thinking ? "Thinking…" : "Thought",
      status: thinking ? "running" : "complete",
      resultDetail: entry.content.trim() ? (
        <VStack xstyle={styles.thought}>
          <Markdown content={entry.content} />
        </VStack>
      ) : undefined,
    };
  }
  // An agent's status line (`acp/mapping.rs`): its first line as the row,
  // the rest (an embedded resource's text, say) as its detail.
  if (entry.kind === "status") {
    const [head, ...rest] = entry.content.trim().split("\n");
    const body = rest.join("\n").trim();
    return {
      key,
      name: "Status",
      target: head,
      status: "complete",
      resultDetail: body ? <Markdown content={body} /> : undefined,
    };
  }
  // The agent's plan: the checklist or proposal as its detail.
  if (entry.kind === "plan") {
    const { plan } = entry;
    const approval = plan.kind === "text" ? plan.approval : undefined;
    return {
      key,
      name: "Plan",
      target: planTarget(plan),
      status:
        approval === "pending"
          ? "pending"
          : approval === "rejected"
            ? "error"
            : "complete",
      errorMessage: approval === "rejected" ? "Rejected" : undefined,
      // A proposal's full text is the Plan tab's; the row opens it.
      stats:
        plan.kind === "text" ? <OpenPlanButton text={plan.text} /> : undefined,
      resultDetail: <PlanDetail plan={plan} />,
    };
  }
  if (entry.kind !== "tool") return null;
  // An agent's question, with what was answered; as any other call when it
  // can't be read.
  const question = questionCall(entry);
  if (question) {
    const isWaiting = question.outcome === "waiting";
    return {
      key,
      name: isWaiting ? "Asking you a question" : "Asked you a question",
      target: questionTarget(question),
      status: isWaiting ? "running" : "complete",
      resultDetail: <QuestionDetail call={question} />,
    };
  }
  const failed = isToolError(entry.result);
  const htmlFile =
    entry.result !== undefined && !failed ? htmlFileOf(entry) : undefined;
  const isRunning = entry.result === undefined;
  return {
    key,
    name: entry.name,
    target: targetOf(entry),
    status: isRunning ? "running" : failed ? "error" : "complete",
    errorMessage: failed ? firstLine(entry.result ?? "") : undefined,
    stats: htmlFile ? (
      <PreviewFileButton path={htmlFile} />
    ) : isBrowserCall(entry) ? (
      <BrowserCallExtras isRunning={isRunning} />
    ) : undefined,
    resultDetail: <ToolDetail entry={entry} />,
  };
}
