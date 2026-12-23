// What a thread's hover card and a project's share.

import { ownerSpendLines } from "@ai-leash/core/transcript";
import type { OwnerUsage } from "@ai-leash/core/types";
import type { ThreadActivity } from "@ai-leash/core/workspace";
import { Icon } from "@astryxdesign/core/Icon";
import {
  MetadataList,
  MetadataListItem,
} from "@astryxdesign/core/MetadataList";
import { Spinner } from "@astryxdesign/core/Spinner";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { QuestionMark, ShieldAlert } from "lucide-react";

// What a thread is doing that the row's status can't say: what still runs
// under it, or what it's waiting for from you. Nothing when neither.
export function HoverCardActivity({ activity }: { activity?: ThreadActivity }) {
  return (
    <>
      {activity?.runningUnder && (
        <HStack gap={1.5} vAlign="center">
          <Spinner size="sm" aria-label="Running" />
          <Text type="supporting">{activity.runningUnder}</Text>
        </HStack>
      )}
      {activity?.attention && (
        <HStack gap={1.5} vAlign="center">
          <Icon
            icon={
              activity.attention === "approval" ? ShieldAlert : QuestionMark
            }
            size="sm"
            color="warning"
          />
          <Text type="supporting">
            {activity.attention === "approval"
              ? "Waiting for you to approve an action"
              : "Waiting for your answer"}
          </Text>
        </HStack>
      )}
    </>
  );
}

// A thread's spend: a small "Cost" title over its own (`threadLabel`), its
// sub-agents' and its side threads', each unit apart; a line only once
// something was reported for it, the section only with one.
export function HoverCardCost({
  usage,
  threadLabel,
}: {
  usage: OwnerUsage | null;
  threadLabel: string;
}) {
  const spend = ownerSpendLines(usage);
  if (!spend.thread && !spend.subAgents && !spend.sideThreads) return null;
  return (
    <VStack gap={1.5}>
      <Text type="supporting" color="secondary" weight="medium">
        Cost
      </Text>
      <MetadataList>
        {spend.thread && (
          <MetadataListItem label={threadLabel}>
            <Text hasTabularNumbers>{spend.thread}</Text>
          </MetadataListItem>
        )}
        {spend.subAgents && (
          <MetadataListItem label="Sub-agents">
            <Text hasTabularNumbers>{spend.subAgents}</Text>
          </MetadataListItem>
        )}
        {spend.sideThreads && (
          <MetadataListItem label="Side threads">
            <Text hasTabularNumbers>{spend.sideThreads}</Text>
          </MetadataListItem>
        )}
      </MetadataList>
    </VStack>
  );
}
