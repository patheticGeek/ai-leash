import { Text } from "@astryxdesign/core/Text";
import { Bot } from "lucide-react";
import { roleLabel, useSubAgents } from "@/data/subAgents";
import { isToolError } from "../../../../lib/chatEntries";
import { useAppStore } from "../../../../store";
import type { PanelEntry } from "../../hooks/useChatStream";
import MessageLine, { LineLink } from "./MessageLine";

function argString(args: unknown, key: string): string | undefined {
  if (args && typeof args === "object" && !Array.isArray(args)) {
    const value = (args as Record<string, unknown>)[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

// An old one-shot sub-agent's finished result (a `sub_agent_result` tool
// pair, from before helpers were long-lived; a helper's replies now arrive
// as "Message from" lines, `FromChat`) as a
// `MessageLine` on the right, outside any activity group or Worked-for
// fold: "Sub-agent finished" (or "errored") and its task, linking to its
// transcript tab (`SubAgentChatTab`); the result shows only once the line
// is opened.
export default function SubAgentResult({
  entry,
}: {
  entry: Extract<PanelEntry, { kind: "tool" }>;
}) {
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const tasks = useSubAgents(activeSessionId);
  const subSessionId = argString(entry.args, "sub_session_id");
  const description = argString(entry.args, "description") ?? "Sub-agent";
  const task = tasks.find((t) => t.subSessionId === subSessionId);
  const failed =
    task?.status === "error" ||
    (task?.status !== "done" && isToolError(entry.result));
  return (
    <MessageLine
      icon={Bot}
      label={`${task?.role ? roleLabel(task.role) : "Sub-agent"} ${
        failed ? "errored" : "finished"
      } ·`}
      sender={<SubAgentName id={subSessionId} description={description} />}
      content={entry.result ?? ""}
      persistKey={`sub-agent-result:${entry.callId}`}
    />
  );
}

// A sub-agent's task on its line: a muted link to its transcript tab, or
// plain muted text when its id isn't known.
export function SubAgentName({
  id,
  description,
}: {
  id: string | undefined;
  description: string;
}) {
  const openChatTab = useAppStore((s) => s.openChatTab);
  if (!id) {
    return (
      <Text type="supporting" color="secondary" maxLines={1}>
        {description}
      </Text>
    );
  }
  return (
    <LineLink
      label={description}
      tooltip="Open its conversation"
      onClick={() => openChatTab(id, description)}
    />
  );
}
