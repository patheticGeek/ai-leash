import type { ChatToolCallItem } from "@astryxdesign/core/Chat";
import { colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { isToolError } from "../../../../lib/chatEntries";
import Markdown from "../../../../ui/Markdown";
import type { PanelEntry } from "../../hooks/useChatStream";
import { PreviewFileButton, ToolDetail } from "./ToolDetail";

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
