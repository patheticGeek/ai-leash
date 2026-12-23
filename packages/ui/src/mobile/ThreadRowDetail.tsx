import { runningSummary } from "@ai-leash/core/workspace";
import { Icon, type IconType } from "@astryxdesign/core/Icon";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import { Bot, SquareTerminal } from "lucide-react";
import { MetaText } from "../primitives";
import { THREAD_STATUS, type ThreadRow } from "./threadRows";

const styles = stylex.create({
  // A long project name is cut short, never the counts next to it.
  text: { minWidth: 0 },
  counts: { flexShrink: 0 },
});

// A thread's second line: how it is, its project, and how many sub-agents and
// background terminals run under it.
export function ThreadRowDetail({ row }: { row: ThreadRow }) {
  const { subAgents, terminals } = row;
  return (
    <HStack gap={2} align="center">
      <Text
        type="supporting"
        color="secondary"
        maxLines={1}
        xstyle={styles.text}
      >
        {[THREAD_STATUS[row.status].label, row.projectName]
          .filter(Boolean)
          .join(" · ")}
      </Text>
      {subAgents + terminals > 0 && (
        <HStack
          gap={2}
          align="center"
          role="img"
          aria-label={runningSummary({
            subAgents,
            commands: terminals,
            limited: 0,
          })}
          xstyle={styles.counts}
        >
          <Count icon={Bot} count={subAgents} />
          <Count icon={SquareTerminal} count={terminals} />
        </HStack>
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
