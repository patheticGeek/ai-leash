import { Token } from "@astryxdesign/core/Token";
import { VStack } from "@astryxdesign/core/VStack";
import { Bot, Send } from "lucide-react";
import { useSubAgents } from "@/data/subAgents";
import { useThreadSummary, useThreads } from "@/data/threads";
import { isToolError } from "../../../../lib/threadEntries";
import { useAppStore } from "../../../../store";
import type { PanelEntry } from "../../threadStreams";
import FromThread from "./FromThread";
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

// The thread a `send_message` `to` names, in the sending thread's
// project: "project" is its project thread, "Task 12" (the form the tool asks
// for; "12" and "#12" too) task 12's thread.
function useRecipient(to: string | undefined): string | undefined {
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  const self = useThreadSummary(activeThreadId);
  const threads = useThreads();
  if (!to || !self) return undefined;
  const target = to.trim().toLowerCase();
  const inProject = threads.filter((c) => c.projectRoot === self.projectRoot);
  if (["project", "project thread", "project chat"].includes(target)) {
    return inProject.find((c) => c.role === "project")?.id;
  }
  const digits = /^(?:task\s*)?#?(\d+)$/.exec(target)?.[1];
  if (!digits) return undefined;
  const number = Number(digits);
  return inProject.find((c) => c.taskNumber === number)?.id;
}

// A `send_message` this thread's agent made, as a `MessageLine` on the left:
// "Message to" and the recipient linking to its thread, the message itself
// hidden until the line is opened. A failed send is tagged.
export function OutgoingMessage({ entry }: { entry: ToolEntry }) {
  const to = argString(entry.args, "to");
  const recipient = useRecipient(to);
  const failed = isToolError(entry.result);
  return (
    <MessageLine
      isOutgoing
      icon={Send}
      label={recipient ? "Message to" : `Message to ${to ?? "another thread"}`}
      sender={recipient ? <FromThread id={recipient} /> : undefined}
      tag={
        failed ? <Token label="Not sent" size="sm" color="red" /> : undefined
      }
      content={argString(entry.args, "message") ?? ""}
      persistKey={`sent:${entry.callId}`}
    />
  );
}

// A `message_sub_agent` this thread's agent made, as a `MessageLine` on the
// left: "Messaged sub-agent" and the sub-agent's job, linking to its
// transcript tab, the message hidden until the line is opened. A failed
// send is tagged. Its new result comes back as a line of its own later.
export function MessagedSubAgent({ entry }: { entry: ToolEntry }) {
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  const subAgents = useSubAgents(activeThreadId);
  // `sub_agent` is a handle (an id's prefix) or an id; a call saved before
  // the rename to threads named it `sub_session_id`.
  const given = (
    argString(entry.args, "sub_agent") ??
    argString(entry.args, "sub_session_id")
  )?.trim();
  const subAgent = given
    ? subAgents.find((s) => s.subThreadId.startsWith(given))
    : undefined;
  const failed = isToolError(entry.result);
  return (
    <MessageLine
      isOutgoing
      icon={Send}
      label="Messaged sub-agent"
      sender={
        <SubAgentName
          id={subAgent?.subThreadId}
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

interface SpawnedJob {
  description: string;
  prompt: string;
}

// The call's `jobs` (`tasks` in a call saved before the rename).
function spawnedJobs(args: unknown): SpawnedJob[] {
  if (!args || typeof args !== "object" || Array.isArray(args)) return [];
  const record = args as Record<string, unknown>;
  const jobs = record.jobs ?? record.tasks;
  if (!Array.isArray(jobs)) return [];
  return jobs.map((t) => ({
    description: argString(t, "description") ?? "Sub-agent",
    prompt: argString(t, "prompt") ?? "",
  }));
}

// A `spawn_sub_agent` call as one `MessageLine` on the left per sub-agent
// it started: "Sub-agent started · <job>" (or "not started", if the call
// failed), the job linking to its transcript tab; opening the line shows
// the job it was given. How it went is its result's line, later. Which
// sub-agent a job became is the call's live `subAgents` (in order), or,
// once reloaded, the one of this thread's sub-agents with its description.
export function SpawnedSubAgents({ entry }: { entry: ToolEntry }) {
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  const subAgents = useSubAgents(activeThreadId);
  const jobs = spawnedJobs(entry.args);
  const failed = isToolError(entry.result);
  if (jobs.length === 0) return null;
  const claimed = new Set<string>();
  return (
    <VStack gap={1} width="100%">
      {jobs.map((job, i) => {
        const id =
          entry.subAgents?.[i]?.subThreadId ??
          subAgents.find(
            (s) =>
              s.description === job.description && !claimed.has(s.subThreadId),
          )?.subThreadId;
        if (id) claimed.add(id);
        return (
          <MessageLine
            key={id ?? `${entry.callId}:${i}`}
            isOutgoing
            icon={Bot}
            label={
              failed && !id ? "Sub-agent not started ·" : "Sub-agent started ·"
            }
            sender={<SubAgentName id={id} description={job.description} />}
            content={job.prompt}
            persistKey={`spawned:${entry.callId}:${i}`}
          />
        );
      })}
    </VStack>
  );
}
