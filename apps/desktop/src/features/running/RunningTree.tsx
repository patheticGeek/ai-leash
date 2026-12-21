import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TreeList, type TreeListItemData } from "@astryxdesign/core/TreeList";
import type * as stylex from "@stylexjs/stylex";
import { Bot, Square, SquareTerminal, X } from "lucide-react";
import type { AnimationEvent } from "react";
import { presenceXstyle } from "../../hooks/usePresence";
import { formatClockTime, formatDuration } from "../../lib/format";
import { type PresentNode, useRowPresence } from "./rowPresence";
import type { RunningNode } from "./runningItems";

// The pattern for "things running under X" (docs/design-guide.md): one row
// per running thing, what started something nested under it, as an Astryx
// `TreeList` with no guide lines, so indentation and the chevron carry the
// hierarchy. A row: its kind's icon, its name on one line (the full text on
// hover), how long it has run ("Rate limited · resets 3:05 PM" for one
// stopped on a usage limit, "Was rate limited · reset 3:05 PM" once that
// limit has reset, "Waiting" when only what it started still runs), a stop
// icon, and an X that takes a rate-limited one off the list;
// selecting it opens it. A row with children starts expanded. Rows arrive
// and leave with `usePresence`'s motion. `now` (epoch ms) is the caller's
// 1s tick, so the times advance without anything here polling.
// `xstyle`/`onAnimationEnd` are for the caller's own presence on the tree.
export default function RunningTree({
  nodes,
  now,
  label,
  xstyle,
  onAnimationEnd,
}: {
  nodes: RunningNode[];
  now: number;
  // The tree's accessible name.
  label: string;
  xstyle?: stylex.StyleXStyles;
  onAnimationEnd?: (e: AnimationEvent<HTMLElement>) => void;
}) {
  const presence = useRowPresence(nodes);

  const toItem = (n: PresentNode): TreeListItemData => ({
    id: n.id,
    label: <Text maxLines={1}>{n.label}</Text>,
    startContent: (
      <Icon
        icon={n.kind === "sub-agent" ? Bot : SquareTerminal}
        size="sm"
        color="secondary"
      />
    ),
    endContent: <RowEnd node={n} now={now} />,
    onClick: n.onOpen,
    isExpanded: true,
    children: n.children?.map(toItem),
    xstyle:
      n.isLeaving || presence.isNew(n.id)
        ? presenceXstyle(n.isLeaving)
        : undefined,
  });

  return (
    <TreeList
      aria-label={label}
      density="compact"
      variant="noGuides"
      items={presence.nodes.map(toItem)}
      xstyle={xstyle}
      onAnimationEnd={(e: AnimationEvent<HTMLElement>) => {
        onAnimationEnd?.(e);
        if (e.target === e.currentTarget) return;
        // A row's own exit, bubbled up from inside its tree item.
        const id = (e.target as Element)
          .closest("[data-tree-id]")
          ?.getAttribute("data-tree-id");
        if (id && isLeaving(presence.nodes, id)) presence.drop(id);
      }}
    />
  );
}

function isLeaving(nodes: PresentNode[], id: string): boolean {
  return nodes.some(
    (n) => (n.id === id && n.isLeaving) || isLeaving(n.children ?? [], id),
  );
}

function RowEnd({ node, now }: { node: PresentNode; now: number }) {
  return (
    <HStack gap={1} vAlign="center">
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
        <Text type="supporting" color="secondary">
          Waiting
        </Text>
      )}
      {node.status === "running" && (
        <Text type="supporting" color="secondary" hasTabularNumbers>
          {formatDuration((now - node.startedAt) / 1000)}
        </Text>
      )}
      {node.onStop && (
        <IconButton
          variant="ghost"
          size="sm"
          label={node.kind === "sub-agent" ? "Stop sub-agent" : "Stop command"}
          tooltip={
            node.kind === "sub-agent" ? "Stop sub-agent" : "Stop command"
          }
          icon={<Icon icon={Square} size="sm" />}
          onClick={(e) => {
            // In a row, don't also open it.
            e.stopPropagation();
            node.onStop?.();
          }}
        />
      )}
      {node.onDismiss && (
        <IconButton
          variant="ghost"
          size="sm"
          label="Remove from the list"
          tooltip="Remove from the list"
          icon={<Icon icon={X} size="sm" />}
          onClick={(e) => {
            e.stopPropagation();
            node.onDismiss?.();
          }}
        />
      )}
    </HStack>
  );
}
