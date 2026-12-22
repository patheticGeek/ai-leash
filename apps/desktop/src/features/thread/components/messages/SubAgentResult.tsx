import { Text } from "@astryxdesign/core/Text";
import { Bot } from "lucide-react";
import { useSubAgents } from "@/data/subAgents";
import { isToolError } from "../../../../lib/threadEntries";
import { useAppStore } from "../../../../store";
import type { PanelEntry } from "../../threadStreams";
import MessageLine, { LineLink } from "./MessageLine";

function argString(args: unknown, key: string): string | undefined {
  if (args && typeof args === "object" && !Array.isArray(args)) {
    const value = (args as Record<string, unknown>)[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

// A sub-agent's finished result (`thread::record_sub_agent_result`) as a
// `MessageLine` on the right, outside any activity group or Worked-for
// fold: "Sub-agent finished" (or "errored") and its task, linking to its
// transcript tab (`SubAgentThreadTab`); the result shows only once the line
// is opened.
export default function SubAgentResult({
  entry,
}: {
  entry: Extract<PanelEntry, { kind: "tool" }>;
}) {
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  const subAgents = useSubAgents(activeThreadId);
  // `sub_session_id` in a result saved before the rename to threads.
  const subThreadId =
    argString(entry.args, "sub_thread_id") ??
    argString(entry.args, "sub_session_id");
  const description = argString(entry.args, "description") ?? "Sub-agent";
  const task = subAgents.find((t) => t.subThreadId === subThreadId);
  const failed =
    task?.status === "error" ||
    (task?.status !== "done" && isToolError(entry.result));
  return (
    <MessageLine
      icon={Bot}
      label={failed ? "Sub-agent errored ·" : "Sub-agent finished ·"}
      sender={<SubAgentName id={subThreadId} description={description} />}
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
  const openThreadTab = useAppStore((s) => s.openThreadTab);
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
      tooltip="Open its thread"
      onClick={() => openThreadTab(id, description)}
    />
  );
}
