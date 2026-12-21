import { Token } from "@astryxdesign/core/Token";
import { VStack } from "@astryxdesign/core/VStack";
import { Bot, Send } from "lucide-react";
import { useConversation, useConversations } from "@/data/conversations";
import { useSubAgents } from "@/data/subAgents";
import { isToolError } from "../../../../lib/chatEntries";
import { useAppStore } from "../../../../store";
import type { PanelEntry } from "../../chatStreams";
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
// project: "project" is its project chat, "Task 12" (the form the tool asks
// for; "12" and "#12" too) task 12's chat.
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
  const digits = /^(?:task\s*)?#?(\d+)$/.exec(target)?.[1];
  if (!digits) return undefined;
  const number = Number(digits);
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

// A `message_sub_agent` this chat's agent made, as a `MessageLine` on the
// left: "Messaged sub agent" and the sub-agent's task, linking to its
// transcript tab, the message hidden until the line is opened. A failed
// send is tagged. Its new result comes back as a line of its own later.
export function MessagedSubAgent({ entry }: { entry: ToolEntry }) {
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const subAgents = useSubAgents(activeSessionId);
  const given = argString(entry.args, "sub_session_id")?.trim();
  const subAgent = subAgents.find((s) => s.subSessionId === given);
  const failed = isToolError(entry.result);
  return (
    <MessageLine
      isOutgoing
      icon={Send}
      label="Messaged sub agent"
      sender={
        <SubAgentName
          id={subAgent?.subSessionId}
          description={subAgent?.description ?? given ?? "Sub-agent"}
        />
      }
      tag={
        failed ? <Token label="Not sent" size="sm" color="red" /> : undefined
      }
      content={argString(entry.args, "message") ?? ""}
      persistKey={`messaged-sub-agent:${entry.callId}`}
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

// A `spawn_sub_agent` call as one `MessageLine` on the left per sub-agent
// it started: "Sub-agent started · <task>" (or "not started", if the call
// failed), the task linking to its transcript tab; opening the line shows
// the task it was given. How it went is its result's line, later. Which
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
        return (
          <MessageLine
            key={id ?? `${entry.callId}:${i}`}
            isOutgoing
            icon={Bot}
            label={
              failed && !id ? "Sub-agent not started ·" : "Sub-agent started ·"
            }
            sender={<SubAgentName id={id} description={task.description} />}
            content={task.prompt}
            persistKey={`spawned:${entry.callId}:${i}`}
          />
        );
      })}
    </VStack>
  );
}
