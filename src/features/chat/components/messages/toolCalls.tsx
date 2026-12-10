import { Button } from "@astryxdesign/core/Button";
import type { ChatToolCallItem } from "@astryxdesign/core/Chat";
import { CodeBlock } from "@astryxdesign/core/CodeBlock";
import { Icon } from "@astryxdesign/core/Icon";
import { colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { Eye } from "lucide-react";
import { isToolError } from "../../../../lib/chatEntries";
import { useAppStore } from "../../../../store";
import Markdown from "../../../../ui/Markdown";
import type { PanelEntry } from "../../hooks/useChatStream";

// How a transcript's thinking and tool entries become rows of Astryx's
// `ChatToolCalls` (status icon, mono name, target, expandable detail). The
// grouping — which entries share one `ChatToolCalls` — is
// `entryGrouping.ts`'s; this only decides what one row shows.

const styles = stylex.create({
  thought: {
    color: colorVars["--color-text-secondary"],
    fontStyle: "italic",
  },
});

// "1 thought", "3 tools used" — the counts on a group's or turn's label.
export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

// What an `ActivityGroup` / `WorkSummary` label says it holds.
export function activitySummary(entries: PanelEntry[], indices: number[]) {
  let thoughts = 0;
  let tools = 0;
  let messages = 0;
  for (const i of indices) {
    const entry = entries[i];
    if (entry.kind === "thinking") thoughts++;
    else if (entry.kind === "text") messages++;
    else if (entry.kind === "tool") tools++;
  }
  return [
    thoughts > 0 && plural(thoughts, "thought", "thoughts"),
    tools > 0 && plural(tools, "tool used", "tools used"),
    messages > 0 && plural(messages, "message", "messages"),
  ]
    .filter(Boolean)
    .join(" · ");
}

function firstLine(text: string): string {
  return text.trim().split("\n")[0] ?? "";
}

// The argument most tools are "about" — a path, a command, a query — so the
// row reads `read  src/App.tsx` rather than a JSON blob. Falls back to the
// whole arguments object on one line.
const TARGET_KEYS = [
  "path",
  "file_path",
  "filePath",
  "command",
  "cmd",
  "pattern",
  "query",
  "url",
  "description",
  "name",
];

function toolTarget(args: unknown): string | undefined {
  if (args && typeof args === "object" && !Array.isArray(args)) {
    const record = args as Record<string, unknown>;
    for (const key of TARGET_KEYS) {
      const value = record[key];
      if (typeof value === "string" && value.trim()) return firstLine(value);
    }
  }
  const json = JSON.stringify(args);
  if (!json || json === "{}" || json === "null") return undefined;
  return json;
}

// The `.html`/`.htm` file a tool call wrote or read, if any — its row gets a
// Preview button.
function htmlFileOf(args: unknown): string | undefined {
  if (!args || typeof args !== "object" || Array.isArray(args)) return;
  const record = args as Record<string, unknown>;
  for (const key of ["path", "file_path", "filePath"]) {
    const value = record[key];
    if (typeof value === "string" && /\.html?$/i.test(value.trim())) {
      return value.trim();
    }
  }
}

// Opens a tool call's `.html` file in a preview tab, read from the active
// conversation's checkout. It sits inside the row, which is itself a
// button toggling the call's detail, so its click and keys stop there.
function PreviewFileButton({ path }: { path: string }) {
  const openPreviewTab = useAppStore((s) => s.openPreviewTab);
  const sessionId = useAppStore((s) => s.activeSessionId);
  return (
    <Button
      variant="ghost"
      size="sm"
      label="Preview"
      icon={<Icon icon={Eye} size="sm" />}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        openPreviewTab({ path, sessionId });
      }}
    />
  );
}

// A tool call's expanded detail: its input and its output (titled "Error" when the result is one).
function ToolDetail({
  entry,
}: {
  entry: Extract<PanelEntry, { kind: "tool" }>;
}) {
  const failed = isToolError(entry.result);
  return (
    <VStack gap={2} width="100%">
      <CodeBlock
        code={JSON.stringify(entry.args, null, 2) ?? "null"}
        language="json"
        title="Input"
        hasLanguageLabel={false}
        size="sm"
        width="100%"
        maxHeight={240}
        isWrapped
      />
      {entry.result !== undefined && (
        <CodeBlock
          code={entry.result || "(no output)"}
          title={failed ? "Error" : "Output"}
          hasLanguageLabel={false}
          size="sm"
          width="100%"
          maxHeight={240}
          isWrapped
        />
      )}
    </VStack>
  );
}

// One thinking or tool entry as a `ChatToolCalls` row. `isLast` — whether
// it's the transcript's last entry — is what makes an unfinished thought
// "Thinking…" rather than a thought the stream simply never closed.
export function toolCallFor(
  entry: PanelEntry,
  index: number,
  isLast: boolean,
): ChatToolCallItem | null {
  const key = String(index);
  if (entry.kind === "thinking") {
    const thinking = !entry.done && isLast;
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
  if (entry.kind !== "tool") return null;
  const failed = isToolError(entry.result);
  const htmlFile =
    entry.result !== undefined && !failed ? htmlFileOf(entry.args) : undefined;
  return {
    key,
    name: entry.name,
    target: toolTarget(entry.args),
    status:
      entry.result === undefined ? "running" : failed ? "error" : "complete",
    errorMessage: failed ? firstLine(entry.result ?? "") : undefined,
    stats: htmlFile ? <PreviewFileButton path={htmlFile} /> : undefined,
    resultDetail: <ToolDetail entry={entry} />,
  };
}
