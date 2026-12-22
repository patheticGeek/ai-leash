import { formatClockTime, formatDuration } from "@ai-leash/core/text";
import type { PresentNode, RunningNode } from "@ai-leash/core/workspace";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { StyleXStyles } from "@stylexjs/stylex";
import { Bot, ExternalLink, Square, SquareTerminal, X } from "lucide-react";
import { type AnimationEvent, useState } from "react";
import MetaText from "../primitives/MetaText";
import type { RowAction } from "../primitives/rowActions";
import { type TreeRowNode, TreeRows } from "../primitives/TreeRows";
import { useRowPresence } from "./useRowPresence";

// A name longer than this is likely cut: it shows in full on hover.
const LONG_LABEL = 48;

export interface RunningTreeProps {
  nodes: RunningNode[];
  // Epoch ms, the caller's 1s tick: the times advance without anything here
  // polling.
  now: number;
  // The tree's accessible name.
  label: string;
  // For the caller's own presence on the tree.
  xstyle?: StyleXStyles;
  onAnimationEnd?: (e: AnimationEvent<HTMLElement>) => void;
}

// The pattern for "things running under X" (docs/design-guide.md): one row
// per running thing, what started something nested under it, on `TreeRows`.
// A row: its kind's icon, its name on one line, how long it has run ("Rate
// limited · resets 3:05 PM" for one stopped on a usage limit, "Was rate
// limited · reset 3:05 PM" once that limit has reset, "Waiting" when only
// what it started still runs), a stop button, and an X that takes a
// rate-limited one off the list; selecting it opens it. A row with children
// starts expanded, with a chevron to fold it. Rows arrive and leave with
// `usePresence`'s motion.
export function RunningTree({
  nodes,
  now,
  label,
  xstyle,
  onAnimationEnd,
}: RunningTreeProps) {
  const presence = useRowPresence(nodes);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const all = flatten(presence.nodes);
  const expanded = new Set(
    all.map((n) => n.id).filter((id) => !collapsed.has(id)),
  );

  const toRow = (n: PresentNode): TreeRowNode => ({
    id: n.id,
    label: n.label,
    icon: n.kind === "sub-agent" ? Bot : SquareTerminal,
    hoverCard: n.label.length > LONG_LABEL ? <Text>{n.label}</Text> : undefined,
    endContent: <RowEnd node={n} now={now} />,
    menuLabel: n.kind === "sub-agent" ? "Sub-agent options" : "Command options",
    actions: rowActions(n),
    children: n.children?.map(toRow),
    hasToggle: true,
    motion: n.isLeaving ? "exit" : presence.isNew(n.id) ? "enter" : undefined,
  });

  return (
    <VStack xstyle={xstyle} onAnimationEnd={onAnimationEnd}>
      <TreeRows
        label={label}
        size="sm"
        nodes={presence.nodes.map(toRow)}
        expandedIds={expanded}
        onExpandedChange={(id, isExpanded) =>
          setCollapsed((ids) => {
            const next = new Set(ids);
            if (isExpanded) next.delete(id);
            else next.add(id);
            return next;
          })
        }
        selection="none"
        onActivate={(id) => all.find((n) => n.id === id)?.onOpen()}
        onExited={presence.drop}
      />
    </VStack>
  );
}

function flatten(nodes: PresentNode[]): PresentNode[] {
  return nodes.flatMap((n) => [n, ...flatten(n.children ?? [])]);
}

function rowActions(node: PresentNode): RowAction[] {
  if (node.isLeaving) return [];
  const actions: RowAction[] = [];
  if (node.onStop) {
    actions.push({
      id: "stop",
      label: node.kind === "sub-agent" ? "Stop sub-agent" : "Stop terminal",
      icon: Square,
      isInline: true,
      onSelect: node.onStop,
    });
  }
  if (node.onDismiss) {
    actions.push({
      id: "dismiss",
      label: "Remove from the list",
      icon: X,
      isInline: true,
      onSelect: node.onDismiss,
    });
  }
  actions.push({
    id: "open",
    label: node.kind === "sub-agent" ? "Open its thread" : "Show output",
    icon: ExternalLink,
    onSelect: node.onOpen,
  });
  return actions;
}

function RowEnd({ node, now }: { node: PresentNode; now: number }) {
  return (
    <HStack as="span" gap={1} vAlign="center">
      {node.status === "limited" && (
        <Text type="supporting" color="secondary" maxLines={1}>
          {!node.resetsAt
            ? "Rate limited"
            : node.resetsAt > now
              ? `Rate limited · resets ${formatClockTime(node.resetsAt)}`
              : `Was rate limited · reset ${formatClockTime(node.resetsAt)}`}
        </Text>
      )}
      {node.status === "waiting" && (
        <MetaText color="secondary">Waiting</MetaText>
      )}
      {node.status === "running" && (
        <MetaText color="secondary">
          {formatDuration((now - node.startedAt) / 1000)}
        </MetaText>
      )}
    </HStack>
  );
}
