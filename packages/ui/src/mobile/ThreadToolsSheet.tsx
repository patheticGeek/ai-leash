import type { RemoteSideThread, RemoteSubAgent } from "@ai-leash/core/remote";
import { formatRelativeAge } from "@ai-leash/core/text";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { Wrench } from "lucide-react";
import { PanelRows } from "../panels/PanelRows";
import { PanelEmptyState } from "../panels/PanelStates";
import { MetaText } from "../primitives";
import { useHostClock } from "../thread/useHostClock";
import { SUB_AGENT_STATE } from "./openThread";

export interface ThreadToolsSheetProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  subAgents: readonly RemoteSubAgent[];
  sideThreads: readonly RemoteSideThread[];
  onOpenThread: (id: string) => void;
}

// What goes with a thread, from the bottom of its screen: the threads that
// belong to it. Its diff, files, Actions and terminals go in here too.
export function ThreadToolsSheet({
  isOpen,
  onOpenChange,
  subAgents,
  sideThreads,
  onOpenThread,
}: ThreadToolsSheetProps) {
  const now = useHostClock(60_000);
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
        {subAgents.length + sideThreads.length === 0 && (
          <PanelEmptyState
            icon={Wrench}
            title="Nothing here yet"
            description="Sub-agents and side threads of this thread show up here."
          />
        )}
        {subAgents.length > 0 && (
          <VStack gap={2}>
            <Text type="label">Sub-agents</Text>
            <PanelRows
              label="Sub-agents"
              isInset={false}
              onActivate={onOpenThread}
              rows={subAgents.map(
                ({ id, description, state, startedAt, finishedAt }) => {
                  const { variant, label } = SUB_AGENT_STATE[state];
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
                        isPulsing={state === "running"}
                      />
                    ),
                  };
                },
              )}
            />
          </VStack>
        )}
        {sideThreads.length > 0 && (
          <VStack gap={2}>
            <Text type="label">Side threads</Text>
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
          </VStack>
        )}
      </VStack>
    </BottomSheet>
  );
}
