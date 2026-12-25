import { isToolError, type PanelEntry } from "@ai-leash/core/transcript";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import { Bot } from "lucide-react";
import { useContext } from "react";
import MessageLine, { LineLink } from "./MessageLine";
import { ThreadSurfaceContext } from "./threadSurface";
import { argString } from "./toolArgs";

const styles = stylex.create({
  // A long one leaves room for the job.
  model: { maxWidth: "7rem" },
});

// A sub-agent's finished result (`thread::record_sub_agent_result`) as a
// `MessageLine` on the right, outside any activity group or Worked-for
// fold: "Sub-agent finished" (or "errored") and its task, linking to its
// transcript; the result shows only once the line is opened.
export default function SubAgentResult({
  entry,
}: {
  entry: Extract<PanelEntry, { kind: "tool" }>;
}) {
  const { subAgents } = useContext(ThreadSurfaceContext);
  // `sub_session_id` in a result saved before the rename to threads.
  const subThreadId =
    argString(entry.args, "sub_thread_id") ??
    argString(entry.args, "sub_session_id");
  const description = argString(entry.args, "description") ?? "Sub-agent";
  const task = subAgents.find((t) => t.id === subThreadId);
  const failed =
    task?.status === "error" ||
    (task?.status !== "done" && isToolError(entry.result));
  return (
    <MessageLine
      icon={Bot}
      label={failed ? "Sub-agent errored ·" : "Sub-agent finished ·"}
      sender={<SubAgentName id={subThreadId} description={description} />}
      tag={task?.shownModel && <SubAgentModel name={task.shownModel} />}
      content={entry.result ?? ""}
      persistKey={`sub-agent-result:${entry.callId}`}
    />
  );
}

// The model a sub-agent runs on, at the end of its line, where that says it
// (`SurfaceSubAgent.shownModel`).
export function SubAgentModel({ name }: { name: string }) {
  return (
    <Text
      type="supporting"
      color="secondary"
      maxLines={1}
      hasTruncateTooltip={false}
      xstyle={styles.model}
    >
      · {name}
    </Text>
  );
}

// A sub-agent's task on its line: a muted link to its transcript, or plain
// muted text when its id isn't known.
export function SubAgentName({
  id,
  description,
}: {
  id: string | undefined;
  description: string;
}) {
  const { onOpenSubAgent } = useContext(ThreadSurfaceContext);
  return (
    <LineLink
      label={description}
      tooltip="Open its thread"
      onClick={
        id !== undefined && onOpenSubAgent
          ? () => onOpenSubAgent(id, description)
          : undefined
      }
    />
  );
}
