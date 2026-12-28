// The side panel's tab chooser, shown behind its + button and while it has no
// tabs: one row per tool, with a short description and its shortcut. Under
// them, the shells other devices opened in this checkout that have no tab
// here. Each list is one tab stop (`useRowList`).

import { Badge } from "@astryxdesign/core/Badge";
import { Center } from "@astryxdesign/core/Center";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Item } from "@astryxdesign/core/Item";
import { Kbd } from "@astryxdesign/core/Kbd";
import { Text } from "@astryxdesign/core/Text";
import { focusVars } from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { type LucideIcon, SquareTerminal, X } from "lucide-react";
import { RowFrame } from "../primitives/RowFrame";
import { type RowAction, rowFocusStyles } from "../primitives/rowActions";
import { useRowList } from "../primitives/useRowList";

const styles = stylex.create({
  fill: { height: "100%" },
  list: { maxWidth: "28rem" },
  // Three rows of `terminal`'s height; the rest scrolls.
  terminals: {
    maxHeight: "9.75rem",
    overflowY: "auto",
  },
  terminal: {
    height: "3.25rem",
    flexShrink: 0,
    // Inside the row: outside it, the scrolling list would cut it off.
    outlineOffset: `calc(-1 * ${focusVars["--focus-outline-width"]})`,
  },
});

export interface TabTool {
  id: string;
  label: string;
  hint?: string;
  icon: LucideIcon;
  // Its shortcut, as Astryx's `Kbd` takes it.
  keys?: string;
  // How many run now (sub-agents); no badge for none.
  runningCount?: number;
  // Can't be used right now: greyed out, never left out.
  isDisabled?: boolean;
}

/** A shell another device opened, which has no tab here. */
export interface OtherTerminal {
  id: string;
  title: string;
  /** The name of the device it was opened on. */
  openedOn: string;
  isBusy: boolean;
}

function OtherTerminals({
  terminals,
  onOpen,
  onClose,
}: {
  terminals: readonly OtherTerminal[];
  onOpen: (id: string) => void;
  onClose: (id: string) => void;
}) {
  const list = useRowList({
    ids: terminals.map((terminal) => terminal.id),
    selection: "none",
    onActivate: onOpen,
  });
  const label = `Terminals from other devices (${terminals.length})`;
  return (
    <VStack gap={2} width="100%">
      <Text type="label" color="secondary">
        {label}
      </Text>
      <VStack
        {...list.listProps}
        aria-label={label}
        width="100%"
        xstyle={styles.terminals}
      >
        {terminals.map(({ id, title, openedOn, isBusy }, index) => {
          const actions: RowAction[] = [
            {
              id: "close",
              label: "Close terminal",
              icon: X,
              isInline: true,
              isDestructive: true,
              onSelect: () => onClose(id),
            },
          ];
          return (
            <RowFrame
              key={id}
              rowId={id}
              menuLabel="Terminal options"
              actions={actions}
            >
              {({ actions, revealProps }) => (
                <Item
                  {...revealProps}
                  {...list.getRowProps(id, {
                    label: title,
                    posInSet: index + 1,
                    setSize: terminals.length,
                    hasMenu: true,
                  })}
                  density="compact"
                  label={title}
                  description={openedOn}
                  startContent={
                    <Icon
                      icon={SquareTerminal}
                      size="sm"
                      color={isBusy ? "warning" : "secondary"}
                    />
                  }
                  endContent={actions}
                  // The row's buttons and menu are inside it: a click on
                  // one of theirs isn't one on the row.
                  onClick={(e) => {
                    const target = e.target as Element;
                    if (
                      e.currentTarget.contains(target) &&
                      !target.closest("button, [role=menu]")
                    ) {
                      onOpen(id);
                    }
                  }}
                  xstyle={[rowFocusStyles.ring, styles.terminal]}
                />
              )}
            </RowFrame>
          );
        })}
      </VStack>
    </VStack>
  );
}

export function TabPicker({
  tools,
  onPick,
  terminals = [],
  onOpenTerminal = () => {},
  onCloseTerminal = () => {},
}: {
  tools: readonly TabTool[];
  onPick: (id: string) => void;
  terminals?: readonly OtherTerminal[];
  onOpenTerminal?: (id: string) => void;
  /** Ends it, on every device. */
  onCloseTerminal?: (id: string) => void;
}) {
  const list = useRowList({
    ids: tools.map((tool) => tool.id),
    selection: "none",
    onActivate: onPick,
  });
  return (
    <Center padding={6} xstyle={styles.fill}>
      <VStack gap={4} width="100%" xstyle={styles.list}>
        <Text type="label" color="secondary">
          Open a tab
        </Text>
        <VStack
          {...list.listProps}
          aria-label="Open a tab"
          gap={1}
          width="100%"
        >
          {tools.map((tool, index) => (
            <Item
              key={tool.id}
              {...list.getRowProps(tool.id, {
                label: tool.label,
                posInSet: index + 1,
                setSize: tools.length,
                isDisabled: tool.isDisabled,
              })}
              label={tool.label}
              description={tool.hint}
              startContent={
                <Icon icon={tool.icon} size="sm" color="secondary" />
              }
              endContent={
                <HStack gap={2} vAlign="center">
                  {!!tool.runningCount && (
                    <Badge variant="info" label={tool.runningCount} />
                  )}
                  {tool.keys && <Kbd keys={tool.keys} />}
                </HStack>
              }
              isDisabled={tool.isDisabled}
              onClick={() => onPick(tool.id)}
              xstyle={rowFocusStyles.ring}
            />
          ))}
        </VStack>
        {terminals.length > 0 && (
          <OtherTerminals
            terminals={terminals}
            onOpen={onOpenTerminal}
            onClose={onCloseTerminal}
          />
        )}
      </VStack>
    </Center>
  );
}
