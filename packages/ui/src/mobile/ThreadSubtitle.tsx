import type { Lists, RemotePrompt } from "@ai-leash/core/remote";
import type { SubAgent } from "@ai-leash/core/types";
import { useElapsed } from "../board/useElapsed";
import { useHostClock } from "../thread/useHostClock";
import {
  type OpenThread,
  openThreadPlace,
  runningSince,
  subAgentModel,
  subAgentState,
} from "./openThread";
import {
  isWaiting,
  projectNameOf,
  THREAD_STATUS,
  threadRowOf,
} from "./threadRows";

// The line under an open thread's name: what it waits for, how long it's been
// at it, or else where it is and how it ended. A sub-agent's has its model.
export function ThreadSubtitle({
  open,
  projects,
  subAgents,
  prompts,
}: {
  open: OpenThread | null;
  projects: Lists["projects"];
  subAgents: readonly SubAgent[];
  // Those it waits on the user for.
  prompts: readonly RemotePrompt[];
}) {
  const now = useHostClock(60_000);
  if (!open) return null;
  const status =
    open.kind === "thread"
      ? threadRowOf(
          open.thread,
          projectNameOf(open.thread, projects) ?? "No project",
          prompts,
        ).status
      : prompts[0]?.kind;
  if (status && isWaiting(status)) return THREAD_STATUS[status].label;

  const since = runningSince(open);
  // What it runs on comes first: that's what isn't said anywhere else here.
  if (open.kind === "sub-agent") {
    const model = subAgentModel(open.subAgent);
    if (since !== null) return <Running since={since} before={model} />;
    const { label } = subAgentState(open.subAgent, now);
    return [model ?? "Sub-agent", label].join(" · ");
  }
  const running = subAgents.filter((s) => s.state === "running").length;
  const count =
    running > 0
      ? running === 1
        ? "1 sub-agent"
        : `${running} sub-agents`
      : undefined;
  if (since !== null) return <Running since={since} after={count} />;
  const state =
    status && status !== "idle" ? THREAD_STATUS[status].label : undefined;
  return [...openThreadPlace(open, projects), state, count]
    .filter(Boolean)
    .join(" · ");
}

function Running({
  since,
  before,
  after,
}: {
  since: number;
  before?: string;
  after?: string;
}) {
  const elapsed = useElapsed(since);
  return [before, `Running for ${elapsed}`, after].filter(Boolean).join(" · ");
}
