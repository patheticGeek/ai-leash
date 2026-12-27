import { Icon, type IconType } from "@astryxdesign/core/Icon";
import { HStack, StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import { Bot, SquareTerminal } from "lucide-react";
import { MetaText } from "../primitives";
import type { ThreadRow } from "./threadRows";

const styles = stylex.create({
  // A long project name is cut short, never the counts next to it, nor the
  // branch, unless that would leave the project no room.
  project: { minWidth: 0 },
  counts: { flexShrink: 0 },
  branch: { flexShrink: 0, maxWidth: "60%" },
});

// A thread's second line, as the nav panel's flat list has it: its project on the
// left, its branch on the right. After the project, how many sub-agents and
// background terminals run under it. How it is, its icon says.
export function ThreadRowDetail({ row }: { row: ThreadRow }) {
  const { subAgents, terminals, projectName, branch } = row;
  return (
    <HStack gap={2} align="center">
      <StackItem size="fill" xstyle={styles.project}>
        <HStack gap={2} align="center">
          <Text
            type="supporting"
            color="secondary"
            maxLines={1}
            hasTruncateTooltip={false}
            xstyle={styles.project}
          >
            {projectName}
          </Text>
          {subAgents + terminals > 0 && (
            <HStack
              gap={2}
              align="center"
              role="img"
              aria-label={row.activity.runningUnder}
              xstyle={styles.counts}
            >
              <Count icon={Bot} count={subAgents} />
              <Count icon={SquareTerminal} count={terminals} />
            </HStack>
          )}
        </HStack>
      </StackItem>
      {branch && (
        <Text
          type="supporting"
          color="secondary"
          maxLines={1}
          hasTruncateTooltip={false}
          xstyle={styles.branch}
        >
          {branch}
        </Text>
      )}
    </HStack>
  );
}

function Count({ icon, count }: { icon: IconType; count: number }) {
  if (count === 0) return null;
  return (
    <HStack gap={0.5} align="center">
      <Icon icon={icon} size="sm" color="secondary" />
      <MetaText color="secondary">{count}</MetaText>
    </HStack>
  );
}
