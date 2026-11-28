import { Token } from "@astryxdesign/core/Token";
import { VStack } from "@astryxdesign/core/VStack";
import { Bot, Send } from "lucide-react";
import { useConversation, useConversations } from "@/data/conversations";
import { type SubAgentTask, useSubAgents } from "@/data/subAgents";
import { isToolError } from "../../../../lib/chatEntries";
import { useAppStore } from "../../../../store";
import type { PanelEntry } from "../../hooks/useChatStream";
import FromChat from "./FromChat";
import MessageLine from "./MessageLine";
import { SubAgentName } from "./SubAgentResult";

type ToolEntry = Extract<PanelEntry, { kind: "tool" }>;

function argString(args: unknown, key: string): string | undefined {
  if (args && typeof args === "object" && !Array.isArray(args)) {
    const value = (args as Record<string, unknown>)[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

// The conversation a `send_message` `to` names, in the sending chat's
// project: "project" is its project chat, "#12" task 12's chat.
function useRecipient(to: string | undefined): string | undefined {
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const self = useConversation(activeSessionId);
  const conversations = useConversations();
  if (!to || !self) return undefined;
  const target = to.trim().toLowerCase();
  const inProject = conversations.filter(
    (c) => c.projectRoot === self.projectRoot,
  );
  if (target === "project" || target === "project chat") {
    return inProject.find((c) => c.role === "project")?.id;
  }
  const number = Number(target.replace(/^#/, ""));
  if (!Number.isInteger(number)) return undefined;
  return inProject.find((c) => c.taskNumber === number)?.id;
}

// A `send_message` this chat's agent made, as a `MessageLine` on the left:
// "Message to" and the recipient linking to its chat, the message itself
// hidden until the line is opened. A failed send is tagged.
export function OutgoingMessage({ entry }: { entry: ToolEntry }) {
  const to = argString(entry.args, "to");
  const recipient = useRecipient(to);
  const failed = isToolError(entry.result);
  return (
    <MessageLine
      isOutgoing
      icon={Send}
      label={recipient ? "Message to" : `Message to ${to ?? "another chat"}`}
      sender={recipient ? <FromChat id={recipient} /> : undefined}
      tag={
        failed ? <Token label="Not sent" size="sm" color="red" /> : undefined
      }
      content={argString(entry.args, "message") ?? ""}
      persistKey={`sent:${entry.callId}`}
    />
  );
}

interface SpawnedTask {
  description: string;
  prompt: string;
}

function spawnedTasks(args: unknown): SpawnedTask[] {
  if (!args || typeof args !== "object" || Array.isArray(args)) return [];
  const tasks = (args as Record<string, unknown>).tasks;
  if (!Array.isArray(tasks)) return [];
  return tasks.map((t) => ({
    description: argString(t, "description") ?? "Sub-agent",
    prompt: argString(t, "prompt") ?? "",
  }));
}

const STATUS: Record<
  SubAgentTask["status"],
  { label: string; color: "blue" | "green" | "red" }
> = {
  running: { label: "Running", color: "blue" },
  done: { label: "Done", color: "green" },
  error: { label: "Failed", color: "red" },
};

// A `spawn_sub_agent` call as one `MessageLine` on the left per sub-agent
// it started: "Sub-agent started · <task>", the task linking to its
// transcript tab, and its status; opening the line shows the task it was
// given. Which
// sub-agent a task became is the call's live `subtasks` (in order), or,
// once reloaded, the one of this chat's sub-agents with its description.
export function SpawnedSubAgents({ entry }: { entry: ToolEntry }) {
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const subAgents = useSubAgents(activeSessionId);
  const tasks = spawnedTasks(entry.args);
  const failed = isToolError(entry.result);
  if (tasks.length === 0) return null;
  const claimed = new Set<string>();
  return (
    <VStack gap={1} width="100%">
      {tasks.map((task, i) => {
        const id =
          entry.subtasks?.[i]?.subSessionId ??
          subAgents.find(
            (s) =>
              s.description === task.description &&
              !claimed.has(s.subSessionId),
          )?.subSessionId;
        if (id) claimed.add(id);
        const status = subAgents.find((s) => s.subSessionId === id)?.status;
        const tag = status
          ? STATUS[status]
          : failed
            ? { label: "Not started", color: "red" as const }
            : undefined;
        return (
          <MessageLine
            key={id ?? `${entry.callId}:${i}`}
            isOutgoing
            icon={Bot}
            label="Sub-agent started ·"
            sender={<SubAgentName id={id} description={task.description} />}
            tag={
              tag ? (
                <Token label={tag.label} size="sm" color={tag.color} />
              ) : undefined
            }
            content={task.prompt}
            persistKey={`spawned:${entry.callId}:${i}`}
          />
        );
      })}
    </VStack>
  );
}
