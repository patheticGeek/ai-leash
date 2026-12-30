import { formatRelativeAge } from "@ai-leash/core/text";
import type { SubAgent, Thread } from "@ai-leash/core/types";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import {
  ClipboardList,
  MessagesSquare,
  SquareKanban,
  Wrench,
} from "lucide-react";
import { PanelEmptyState } from "../panels/PanelStates";
import { WorktreeLine } from "../primitives/WorktreeLine";
import { useHostClock } from "../thread/useHostClock";
import { type ActionsTool, actionsToolRow } from "./actionsTool";
import type { Usage } from "./contextUsage";
import { type DiffTool, diffToolRow } from "./diffTool";
import { type FilesTool, filesToolRow } from "./filesTool";
import { type GitTool, gitToolRow } from "./gitTool";
import { sideThreadTitle, subAgentModel, subAgentState } from "./openThread";
import { PhoneDivider, PhoneRows, PhoneSection } from "./PhoneRows";
import { PhoneSheet } from "./PhoneSheet";
import { ThreadStatusIcon } from "./ThreadStatusIcon";
import { type TerminalsTool, terminalsToolRow } from "./terminalsTool";
import { UsageParts } from "./UsageParts";

export interface ThreadToolsSheetProps extends Pick<Usage, "usage" | "quotas"> {
  isOpen: boolean;
  onClose: () => void;
  // Of a project's own thread: its board.
  onOpenBoard?: () => void;
  // Null for a thread with no checkout of its own, all four.
  git: GitTool | null;
  diff: DiffTool | null;
  files: FilesTool | null;
  actionsTool: ActionsTool | null;
  // Null for one that has none of its own.
  terminalsTool: TerminalsTool | null;
  subAgents: readonly SubAgent[];
  // Left out while the thread has no plan.
  onOpenPlan?: () => void;
  sideThreads: readonly Thread[];
  onOpenThread: (id: string) => void;
}

// What goes with a thread: its diff, files, Actions, terminals and branches, the
// threads that belong to it, and what it has used where there's no message box to
// say so.
export function ThreadToolsSheet({
  isOpen,
  onClose,
  onOpenBoard,
  git,
  diff,
  files,
  actionsTool,
  terminalsTool,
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
    actions: actionsTool,
    terminals: terminalsTool,
  };
  const hasTools = git || diff || files || actionsTool || terminalsTool;
  const isEmpty =
    !hasTools &&
    !onOpenBoard &&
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
      {onOpenBoard && (
        <>
          <PhoneRows
            label="Board"
            rows={[
              {
                id: "board",
                label: "Board",
                description: "The project's tasks",
                icon: SquareKanban,
                hasChevron: true,
              },
            ]}
            onActivate={onOpenBoard}
          />
          <PhoneDivider />
        </>
      )}
      {hasTools && (
        <PhoneRows
          label="Tools"
          rows={[
            ...(diff ? [diffToolRow(diff)] : []),
            ...(files ? [filesToolRow(files)] : []),
            ...(actionsTool ? [actionsToolRow(actionsTool)] : []),
            ...(terminalsTool ? [terminalsToolRow(terminalsTool)] : []),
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
              const age = ago(
                isRunning ? startedAt : (finishedAt ?? startedAt),
              );
              // Under a minute has no figure of its own.
              const hasAge =
                age !== "now" && (isRunning || !subAgent.limitResetsAt);
              return {
                id,
                label: `${description}, ${label}`,
                title: description,
                description: (
                  <VStack>
                    <Text type="supporting" color="secondary" maxLines={1}>
                      {[
                        !hasAge
                          ? label
                          : isRunning
                            ? `Running for ${age}`
                            : `${label} ${age} ago`,
                        subAgentModel(subAgent),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                    {subAgent.worktree && (
                      <WorktreeLine worktree={subAgent.worktree} />
                    )}
                  </VStack>
                ),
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
              label: sideThreadTitle(side),
              value: side.state === "running" ? "Running" : ago(side.updatedAt),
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
