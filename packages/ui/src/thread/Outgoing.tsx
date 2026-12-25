import { isToolError, type PanelEntry } from "@ai-leash/core/transcript";
import { Token } from "@astryxdesign/core/Token";
import { VStack } from "@astryxdesign/core/VStack";
import { Bot, Send } from "lucide-react";
import { useContext } from "react";
import FromThread from "./FromThread";
import MessageLine from "./MessageLine";
import { SubAgentModel, SubAgentName } from "./SubAgentResult";
import { ThreadSurfaceContext } from "./threadSurface";
import { argString } from "./toolArgs";

type ToolEntry = Extract<PanelEntry, { kind: "tool" }>;

// A `send_message` this thread's agent made, as a `MessageLine` on the left:
// "Message to" and the recipient ("project", "Task 12") linking to its
// thread, the message itself hidden until the line is opened. A failed send
// is tagged.
export function OutgoingMessage({ entry }: { entry: ToolEntry }) {
  const { ResolveThread } = useContext(ThreadSurfaceContext);
  const to = argString(entry.args, "to");
  const failed = isToolError(entry.result);
  return (
    <ResolveThread target={{ kind: "recipient", to: to ?? "" }}>
      {(recipient) => (
        <MessageLine
          isOutgoing
          icon={Send}
          label={
            recipient ? "Message to" : `Message to ${to ?? "another thread"}`
          }
          sender={recipient ? <FromThread id={recipient.id} /> : undefined}
          tag={
            failed ? (
              <Token label="Not sent" size="sm" color="red" />
            ) : undefined
          }
          content={argString(entry.args, "message") ?? ""}
          persistKey={`sent:${entry.callId}`}
        />
      )}
    </ResolveThread>
  );
}

// A `message_sub_agent` this thread's agent made, as a `MessageLine` on the
// left: "Messaged sub-agent" and the sub-agent's job, linking to its
// transcript tab, the message hidden until the line is opened. A failed
// send is tagged. Its new result comes back as a line of its own later.
export function MessagedSubAgent({ entry }: { entry: ToolEntry }) {
  const { subAgents } = useContext(ThreadSurfaceContext);
  // `sub_agent` is a handle (an id's prefix) or an id; a call saved before
  // the rename to threads named it `sub_session_id`.
  const given = (
    argString(entry.args, "sub_agent") ??
    argString(entry.args, "sub_session_id")
  )?.trim();
  const subAgent = given
    ? subAgents.find((s) => s.id.startsWith(given))
    : undefined;
  const failed = isToolError(entry.result);
  return (
    <MessageLine
      isOutgoing
      icon={Send}
      label="Messaged sub-agent"
      sender={
        <SubAgentName
          id={subAgent?.id}
          description={subAgent?.description ?? given ?? "Sub-agent"}
        />
      }
      tag={
        failed ? (
          <Token label="Not sent" size="sm" color="red" />
        ) : (
          subAgent?.shownModel && <SubAgentModel name={subAgent.shownModel} />
        )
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
  const { subAgents } = useContext(ThreadSurfaceContext);
  const jobs = spawnedJobs(entry.args);
  const failed = isToolError(entry.result);
  if (jobs.length === 0) return null;
  const claimed = new Set<string>();
  return (
    <VStack width="100%">
      {jobs.map((job, i) => {
        const id =
          entry.subAgents?.[i]?.subThreadId ??
          subAgents.find(
            (s) => s.description === job.description && !claimed.has(s.id),
          )?.id;
        if (id) claimed.add(id);
        const model = subAgents.find((s) => s.id === id)?.shownModel;
        return (
          <MessageLine
            key={id ?? `${entry.callId}:${i}`}
            isOutgoing
            icon={Bot}
            label={
              failed && !id ? "Sub-agent not started ·" : "Sub-agent started ·"
            }
            sender={<SubAgentName id={id} description={job.description} />}
            tag={model && <SubAgentModel name={model} />}
            content={job.prompt}
            persistKey={`spawned:${entry.callId}:${i}`}
          />
        );
      })}
    </VStack>
  );
}
