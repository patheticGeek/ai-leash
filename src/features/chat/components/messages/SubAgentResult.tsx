import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { Bot, SquareArrowOutUpRight } from "lucide-react";
import { useSubAgents } from "@/data/subAgents";
import { isToolError } from "../../../../lib/chatEntries";
import { useAppStore } from "../../../../store";
import type { PanelEntry } from "../../hooks/useChatStream";
import IncomingCard from "./IncomingCard";

function argString(args: unknown, key: string): string | undefined {
  if (args && typeof args === "object" && !Array.isArray(args)) {
    const value = (args as Record<string, unknown>)[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

// A sub-agent's finished result (`chat::record_sub_agent_result`) as an
// `IncomingCard` on the right, outside any activity group or Worked-for
// fold: its task and a Done/Failed tag in the header, Open for its
// transcript tab (`SubAgentChatTab`), and the result cut to a few lines with
// Show more when long.
export default function SubAgentResult({
  entry,
}: {
  entry: Extract<PanelEntry, { kind: "tool" }>;
}) {
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const openChatTab = useAppStore((s) => s.openChatTab);
  const tasks = useSubAgents(activeSessionId);
  const subSessionId = argString(entry.args, "sub_session_id");
  const description = argString(entry.args, "description") ?? "Sub-agent";
  const task = tasks.find((t) => t.subSessionId === subSessionId);
  const failed =
    task?.status === "error" ||
    (task?.status !== "done" && isToolError(entry.result));
  return (
    <IncomingCard
      icon={<Icon icon={Bot} size="sm" />}
      sender={
        <Text type="supporting" color="secondary" maxLines={1}>
          {`Sub-agent · ${description}`}
        </Text>
      }
      tag={
        <Token
          label={failed ? "Failed" : "Done"}
          size="sm"
          color={failed ? "red" : "green"}
        />
      }
      actions={
        subSessionId ? (
          <Button
            variant="ghost"
            size="sm"
            label="Open"
            tooltip="Open its conversation"
            endContent={<Icon icon={SquareArrowOutUpRight} size="sm" />}
            onClick={() => openChatTab(subSessionId, description)}
          />
        ) : undefined
      }
      content={entry.result}
      persistKey={`sub-agent-result:${entry.callId}`}
    />
  );
}
