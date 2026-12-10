import { Badge } from "@astryxdesign/core/Badge";
import { Center } from "@astryxdesign/core/Center";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Item } from "@astryxdesign/core/Item";
import { Kbd } from "@astryxdesign/core/Kbd";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { useRunningAgents } from "@/data/subAgents";
import { kbdKeys, SHORTCUTS } from "../../lib/shortcuts";
import { type PanelTabKind, useAppStore } from "../../store";
import { PANEL_TOOL_SHORTCUTS, PICKER_TAB_KINDS } from "../tabs/tabKinds";

const styles = stylex.create({
  fill: { height: "100%" },
  list: { maxWidth: "28rem" },
});

const SHORTCUT_FOR_KIND = new Map(
  PANEL_TOOL_SHORTCUTS.map(([id, kind]) => [kind, SHORTCUTS[id].keys]),
);

export default function TabPicker({
  onPick,
}: {
  onPick: (kind: PanelTabKind) => void;
}) {
  // Scoped to the active conversation, same as `SubAgentsTab.tsx`/
  // `SidePanel.tsx`'s own badge — otherwise this would count another
  // conversation's still-running sub-agents too.
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const running = useRunningAgents(activeSessionId);

  return (
    <Center padding={6} xstyle={styles.fill}>
      <VStack gap={4} width="100%" xstyle={styles.list}>
        <Text type="label" color="secondary">
          Open a tab
        </Text>
        <VStack gap={1} width="100%">
          {PICKER_TAB_KINDS.map((tile) => {
            const keys = SHORTCUT_FOR_KIND.get(tile.kind);
            return (
              <Item
                key={tile.kind}
                label={tile.label ?? tile.kind}
                description={tile.hint}
                startContent={
                  <Icon icon={tile.icon} size="sm" color="secondary" />
                }
                endContent={
                  <HStack gap={2} vAlign="center">
                    {(tile.kind === "subagents" || tile.kind === "helpers") &&
                      running[tile.kind] > 0 && (
                        <Badge variant="info" label={running[tile.kind]} />
                      )}
                    {keys && <Kbd keys={kbdKeys(keys)} />}
                  </HStack>
                }
                // A still-unsent new thread has nothing to ask about yet.
                isDisabled={tile.kind === "sidechat" && !activeSessionId}
                onClick={() => onPick(tile.kind)}
              />
            );
          })}
        </VStack>
      </VStack>
    </Center>
  );
}
