import type { RemoteSideThread, RemoteSubAgent } from "@ai-leash/core/remote";
import { formatRelativeAge } from "@ai-leash/core/text";
import { ClipboardList, MessagesSquare, Wrench } from "lucide-react";
import { PanelEmptyState } from "../panels/PanelStates";
import { useHostClock } from "../thread/useHostClock";
import type { Usage } from "./contextUsage";
import { type DiffTool, diffToolRow } from "./diffTool";
import { type FilesTool, filesToolRow } from "./filesTool";
import { type GitTool, gitToolRow } from "./gitTool";
import { subAgentModel, subAgentState } from "./openThread";
import { PhoneRows, PhoneSection } from "./PhoneRows";
import { PhoneSheet } from "./PhoneSheet";
import { ThreadStatusIcon } from "./ThreadStatusIcon";
import { UsageParts } from "./UsageParts";

export interface ThreadToolsSheetProps extends Pick<Usage, "usage" | "quotas"> {
  isOpen: boolean;
  onClose: () => void;
  // Null for a thread with no checkout of its own, all three.
  git: GitTool | null;
  diff: DiffTool | null;
  files: FilesTool | null;
  subAgents: readonly RemoteSubAgent[];
  // Left out while the thread has no plan.
  onOpenPlan?: () => void;
  sideThreads: readonly RemoteSideThread[];
  onOpenThread: (id: string) => void;
}

// What goes with a thread: its diff, files and branches, the threads that belong
// to it, and what it has used where there's no message box to say so.
export function ThreadToolsSheet({
  isOpen,
  onClose,
  git,
  diff,
  files,
  subAgents,
  onOpenPlan,
  sideThreads,
  onOpenThread,
  usage,
  quotas,
}: ThreadToolsSheetProps) {
  const now = useHostClock(60_000);
  const tools: Record<string, { onOpen: () => void } | null> = {
    git,
    diff,
    files,
  };
  const isEmpty =
    !git &&
    !diff &&
    !files &&
    !onOpenPlan &&
    subAgents.length + sideThreads.length === 0 &&
    !usage &&
    quotas.every((q) => q.pools.length === 0);
  const ago = (at: number) => formatRelativeAge(now / 1000 - at);
  return (
    <PhoneSheet isOpen={isOpen} onClose={onClose} title="Tools">
      {isEmpty && (
        <PanelEmptyState
          icon={Wrench}
          title="Nothing here yet"
          description="Sub-agents and side threads of this thread show up here."
        />
      )}
      {(git || diff || files) && (
        <PhoneRows
          label="Tools"
          rows={[
            ...(diff ? [diffToolRow(diff)] : []),
            ...(files ? [filesToolRow(files)] : []),
            ...(git ? [gitToolRow(git)] : []),
          ]}
          onActivate={(id) => tools[id]?.onOpen()}
        />
      )}
      {subAgents.length > 0 && (
        <PhoneSection title="Sub-agents">
          <PhoneRows
            label="Sub-agents"
            onActivate={onOpenThread}
            rows={subAgents.map((subAgent) => {
              const { id, description, state, startedAt, finishedAt } =
                subAgent;
              const { status, label } = subAgentState(subAgent, now);
              const isRunning = state === "running";
              return {
                id,
                label: `${description}, ${label}`,
                title: description,
                description: [
                  isRunning
                    ? `Running for ${ago(startedAt)}`
                    : subAgent.limitResetsAt
                      ? label
                      : `${label} ${ago(finishedAt ?? startedAt)} ago`,
                  subAgentModel(subAgent),
                ]
                  .filter(Boolean)
                  .join(" · "),
                descriptionLines: 1,
                startContent: <ThreadStatusIcon status={status} />,
                hasChevron: true,
              };
            })}
          />
        </PhoneSection>
      )}
      {onOpenPlan && (
        <PhoneRows
          label="Plan"
          onActivate={onOpenPlan}
          rows={[
            {
              id: "plan",
              label: "Plan",
              icon: ClipboardList,
              hasChevron: true,
            },
          ]}
        />
      )}
      {sideThreads.length > 0 && (
        <PhoneSection title="Side threads">
          <PhoneRows
            label="Side threads"
            onActivate={onOpenThread}
            rows={sideThreads.map((side) => ({
              id: side.id,
              label: side.title ?? "Side thread",
              value: side.runningSince ? "Running" : ago(side.updatedAt),
              icon: MessagesSquare,
              hasChevron: true,
            }))}
          />
        </PhoneSection>
      )}
      <UsageParts usage={usage} quotas={quotas} />
    </PhoneSheet>
  );
}
