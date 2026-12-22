import type { PanelEntry } from "@ai-leash/core/transcript";
import { Text } from "@astryxdesign/core/Text";
import { SquareTerminal } from "lucide-react";
import MessageLine from "./MessageLine";
import { terminalExitContent, terminalExitLabel } from "./terminalExitText";

function argString(args: unknown, key: string): string | undefined {
  if (args && typeof args === "object" && !Array.isArray(args)) {
    const value = (args as Record<string, unknown>)[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

// A background terminal's exit (`tools::terminal_tools::exit_notice`), the
// result that starts the turn reacting to it, as a `MessageLine` on the
// right like a sub-agent's result (`SubAgentResult`): outside any activity
// group or Worked-for fold, "Terminal finished" (failed, stopped) and its
// title or command; its status and last output show once it's opened.
export default function TerminalExit({
  entry,
}: {
  entry: Extract<PanelEntry, { kind: "tool" }>;
}) {
  const name =
    argString(entry.args, "title") ??
    argString(entry.args, "command") ??
    argString(entry.args, "id") ??
    "Background terminal";
  return (
    <MessageLine
      icon={SquareTerminal}
      label={terminalExitLabel(entry.result)}
      sender={
        <Text type="supporting" color="secondary" maxLines={1}>
          {name}
        </Text>
      }
      content={terminalExitContent(entry.result ?? "")}
      persistKey={`terminal-exit:${entry.callId}`}
    />
  );
}
