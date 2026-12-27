import type { Lists, RemotePrompt } from "@ai-leash/core/remote";
import type { SubAgent } from "@ai-leash/core/types";
import { type RunningCounts, runningNames } from "@ai-leash/core/workspace";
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
// at it, or else where it is. How it ended isn't said, as on the desktop. A
// sub-agent's has its model, and its usage limit: no banner says that one.
export function ThreadSubtitle({
  open,
  projects,
  running,
  prompts,
}: {
  open: OpenThread | null;
  projects: Lists["projects"];
  // How many run under it.
  running: RunningCounts;
  // Those it waits on the user for.
  prompts: readonly RemotePrompt[];
}) {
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
    return <SubAgentIdle model={model} subAgent={open.subAgent} />;
  }
  const names = runningNames(running);
  if (since !== null) return <Running since={since} after={names} />;
  return [...openThreadPlace(open, projects), names]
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

function SubAgentIdle({
  model,
  subAgent,
}: {
  model: string | undefined;
  subAgent: SubAgent;
}) {
  const now = useHostClock(60_000);
  const { status, label } = subAgentState(subAgent, now);
  return [model ?? "Sub-agent", status === "rate_limited" && label]
    .filter(Boolean)
    .join(" · ");
}
