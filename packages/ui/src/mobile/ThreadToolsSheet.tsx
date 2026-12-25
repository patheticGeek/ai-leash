import type { RemoteSideThread, RemoteSubAgent } from "@ai-leash/core/remote";
import { formatRelativeAge } from "@ai-leash/core/text";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Wrench } from "lucide-react";
import { PanelRows } from "../panels/PanelRows";
import { PanelEmptyState } from "../panels/PanelStates";
import { MetaText } from "../primitives";
import { useHostClock } from "../thread/useHostClock";
import { type DiffTool, diffToolRow } from "./diffTool";
import { type FilesTool, filesToolRow } from "./filesTool";
import { type GitTool, gitToolRow } from "./gitTool";
import { subAgentState } from "./openThread";
import { SheetPart } from "./SheetPart";
import { UsageParts, type UsagePartsProps } from "./UsageParts";

export interface ThreadToolsSheetProps
  extends Pick<UsagePartsProps, "usage" | "quotas"> {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  // Null for a thread with no checkout of its own, all three.
  git: GitTool | null;
  diff: DiffTool | null;
  files: FilesTool | null;
  subAgents: readonly RemoteSubAgent[];
  sideThreads: readonly RemoteSideThread[];
  onOpenThread: (id: string) => void;
}

// What goes with a thread, from the bottom of its screen: what's checked out, its diff and files, the
// threads that belong to it, and what it has used where there's no message box to
// say so. Its Actions and terminals go in here too.
export function ThreadToolsSheet({
  isOpen,
  onOpenChange,
  git,
  diff,
  files,
  subAgents,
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
    subAgents.length + sideThreads.length === 0 &&
    !usage &&
    quotas.every((q) => q.pools.length === 0);
  const age = (at: number) => (
    <MetaText color="secondary">{formatRelativeAge(now / 1000 - at)}</MetaText>
  );
  return (
    <BottomSheet
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      label="Tools"
      height="hug"
    >
      <VStack gap={4}>
        {isEmpty && (
          <PanelEmptyState
            icon={Wrench}
            title="Nothing here yet"
            description="Sub-agents and side threads of this thread show up here."
          />
        )}
        {(git || diff || files) && (
          <PanelRows
            label="Tools"
            isInset={false}
            rows={[
              ...(git ? [gitToolRow(git)] : []),
              ...(diff ? [diffToolRow(diff)] : []),
              ...(files ? [filesToolRow(files)] : []),
            ]}
            onActivate={(id) => tools[id]?.onOpen()}
          />
        )}
        {subAgents.length > 0 && (
          <SheetPart label="Sub-agents">
            <PanelRows
              label="Sub-agents"
              isInset={false}
              onActivate={onOpenThread}
              rows={subAgents.map((subAgent) => {
                const { id, description, startedAt, finishedAt } = subAgent;
                const { variant, label } = subAgentState(subAgent, now);
                return {
                  id,
                  label: `${description}, ${label}`,
                  title: description,
                  description: label,
                  endContent: age(finishedAt ?? startedAt),
                  startContent: (
                    <StatusDot
                      variant={variant}
                      label={label}
                      isPulsing={subAgent.state === "running"}
                    />
                  ),
                };
              })}
            />
          </SheetPart>
        )}
        {sideThreads.length > 0 && (
          <SheetPart label="Side threads">
            <PanelRows
              label="Side threads"
              isInset={false}
              onActivate={onOpenThread}
              rows={sideThreads.map((side) => ({
                id: side.id,
                label: side.title ?? "Side thread",
                description: side.runningSince ? "Running" : undefined,
                endContent: age(side.updatedAt),
              }))}
            />
          </SheetPart>
        )}
        <UsageParts usage={usage} quotas={quotas} />
      </VStack>
    </BottomSheet>
  );
}
