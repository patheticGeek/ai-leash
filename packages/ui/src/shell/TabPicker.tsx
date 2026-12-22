// The side panel's tab chooser, shown behind its + button and while it has no
// tabs: one row per tool, with a short description and its shortcut. One tab
// stop, like every list (`useRowList`).

import { Badge } from "@astryxdesign/core/Badge";
import { Center } from "@astryxdesign/core/Center";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Item } from "@astryxdesign/core/Item";
import { Kbd } from "@astryxdesign/core/Kbd";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import type { LucideIcon } from "lucide-react";
import { rowFocusStyles } from "../primitives/rowActions";
import { useRowList } from "../primitives/useRowList";

const styles = stylex.create({
  fill: { height: "100%" },
  list: { maxWidth: "28rem" },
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

export function TabPicker({
  tools,
  onPick,
}: {
  tools: readonly TabTool[];
  onPick: (id: string) => void;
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
      </VStack>
    </Center>
  );
}
