// What a thread's hover card and a project's share, so the two read as one:
// the title at the interface size, everything under it a step smaller.

import { ownerSpendLines } from "@ai-leash/core/transcript";
import type { OwnerUsage } from "@ai-leash/core/types";
import type { ThreadActivity } from "@ai-leash/core/workspace";
import { Icon } from "@astryxdesign/core/Icon";
import { Spinner } from "@astryxdesign/core/Spinner";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { BrushCleaning } from "lucide-react";
import type { ReactNode } from "react";
import { ATTENTION_LOOK } from "./attentionLook";
import { hoverCardStyles } from "./hoverCardStyles";

function StatusLine({
  icon,
  isForYou = false,
  children,
}: {
  icon: ReactNode;
  // It waits for the user, so it stands out from the other lines.
  isForYou?: boolean;
  children: ReactNode;
}) {
  return (
    <HStack gap={1.5} vAlign="center">
      <HStack hAlign="center" xstyle={hoverCardStyles.statusIcon}>
        {icon}
      </HStack>
      <Text type="supporting" color={isForYou ? "primary" : "secondary"}>
        {children}
      </Text>
    </HStack>
  );
}

// The name, in two lines at most (no tooltip: the card is a popover itself),
// and under it what the row's status can't say: what it's waiting for from you, what still runs under it and whether it left
// something to clean up.
export function HoverCardHeader({
  title,
  activity,
  needsCleanup = false,
}: {
  title: string;
  activity?: ThreadActivity;
  needsCleanup?: boolean;
}) {
  const attention = activity?.attention;
  return (
    <VStack gap={1}>
      <Text
        weight="medium"
        maxLines={2}
        hasTruncateTooltip={false}
        xstyle={hoverCardStyles.text}
      >
        {title}
      </Text>
      {attention && (
        <StatusLine
          icon={
            <Icon
              icon={ATTENTION_LOOK[attention].icon}
              size="sm"
              color="warning"
            />
          }
          isForYou
        >
          {attention === "approval"
            ? "Waiting for you to approve an action"
            : "Waiting for your answer"}
        </StatusLine>
      )}
      {activity?.runningUnder && (
        <StatusLine icon={<Spinner size="sm" aria-label="Running" />}>
          {activity.runningUnder}
        </StatusLine>
      )}
      {needsCleanup && (
        <StatusLine
          icon={<Icon icon={BrushCleaning} size="sm" color="secondary" />}
        >
          Left something to clean up
        </StatusLine>
      )}
    </VStack>
  );
}

// Label | value rows, made of `HoverCardFact`. Not a `MetadataList`: its rows
// are as tall as a control, which is too loose for lines of text.
export function HoverCardFacts({ children }: { children: ReactNode }) {
  return (
    <VStack as="dl" gap={1}>
      {children}
    </VStack>
  );
}

export function HoverCardFact({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <HStack gap={3} vAlign="start">
      <VStack as="dt" xstyle={hoverCardStyles.factLabel}>
        <Text type="supporting" color="secondary">
          {label}
        </Text>
      </VStack>
      <VStack as="dd" xstyle={hoverCardStyles.factValue}>
        <Text
          type="supporting"
          color="primary"
          hasTabularNumbers
          xstyle={hoverCardStyles.text}
        >
          {children}
        </Text>
      </VStack>
    </HStack>
  );
}

// A small title over a part of the card.
export function HoverCardSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <VStack gap={1}>
      <Text type="supporting" color="secondary" weight="medium">
        {title}
      </Text>
      {children}
    </VStack>
  );
}

// A thread's spend: its own (`threadLabel`), its sub-agents' and its side
// threads', each unit apart; a line only once something was reported for it,
// the section only with one.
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
    <HoverCardSection title="Cost">
      <HoverCardFacts>
        {spend.thread && (
          <HoverCardFact label={threadLabel}>{spend.thread}</HoverCardFact>
        )}
        {spend.subAgents && (
          <HoverCardFact label="Sub-agents">{spend.subAgents}</HoverCardFact>
        )}
        {spend.sideThreads && (
          <HoverCardFact label="Side threads">
            {spend.sideThreads}
          </HoverCardFact>
        )}
      </HoverCardFacts>
    </HoverCardSection>
  );
}
