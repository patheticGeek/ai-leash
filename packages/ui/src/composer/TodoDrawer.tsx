import {
  type TodoList,
  todoProgress,
  todoSummary,
} from "@ai-leash/core/transcript";
import { ChatComposerDrawer } from "@astryxdesign/core/Chat";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Item } from "@astryxdesign/core/Item";
import { Text } from "@astryxdesign/core/Text";
import { focusVars } from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { ListChecks } from "lucide-react";
import type { AnimationEvent } from "react";
import { rowFocusStyles, useRowList } from "../primitives";
import { PlanItemIcon } from "../thread";

const styles = stylex.create({
  // The summary takes the row and cuts the current item, not the count.
  summary: { minWidth: 0 },
  count: { flexShrink: 0 },
  // A long list scrolls inside the drawer, so the message box stays put.
  list: { maxHeight: "40vh", overflowY: "auto", width: "100%" },
  // The list clips at its edges, so the ring sits inside the row.
  row: {
    paddingInline: 0,
    outlineOffset: `calc(-1 * ${focusVars["--focus-outline-width"]})`,
  },
});

// The checklist: one tab stop, ↑ ↓ through the items. They're there to read,
// so Enter does nothing.
function TodoRows({ entries }: { entries: TodoList["entries"] }) {
  const { listProps, getRowProps } = useRowList({
    ids: entries.map((_, i) => String(i)),
    selection: "none",
    onActivate: () => {},
  });
  return (
    <VStack {...listProps} aria-label="To-dos" gap={0.5} xstyle={styles.list}>
      {entries.map((item, i) => (
        <Item
          // biome-ignore lint/suspicious/noArrayIndexKey: items have no id, and a list is replaced whole
          key={i}
          {...getRowProps(String(i), {
            label: item.content,
            posInSet: i + 1,
            setSize: entries.length,
          })}
          density="compact"
          label={item.content}
          startContent={<PlanItemIcon status={item.status} />}
          xstyle={[rowFocusStyles.ring, styles.row]}
        />
      ))}
    </VStack>
  );
}

// The agent's to-do list, pinned above the message box as one of its
// drawers (`ChatComposerDrawer`): collapsed, a live one-line bar — "2 of 5
// done" and the item it's on — that expands to the checklist, each item
// with its status as its icon. Unlike the other drawers it starts
// collapsed: it's there to glance at while the agent works, and it updates
// in place as the agent ticks items off. `ComposerView` shows it while the
// thread has a list (`showsTodoList`), and `usePresence` animates it in and
// out (`xstyle`, `onAnimationEnd`).
export default function TodoDrawer({
  todo,
  xstyle,
  onAnimationEnd,
}: {
  todo: TodoList;
  xstyle?: stylex.StyleXStyles;
  onAnimationEnd?: (e: AnimationEvent<HTMLElement>) => void;
}) {
  const progress = todoProgress(todo.entries);
  const summary = todoSummary(progress);
  return (
    <ChatComposerDrawer
      label="To-dos"
      aria-label={`To-do list, ${summary}`}
      count={progress.total}
      defaultIsCollapsed
      collapsedSummary={
        <HStack gap={2} align="center" xstyle={styles.summary}>
          <Icon icon={ListChecks} size="xsm" color="secondary" />
          <Text
            size="sm"
            color="primary"
            hasTabularNumbers
            xstyle={styles.count}
          >
            {summary}
          </Text>
          {progress.current && (
            <Text size="sm" color="secondary" maxLines={1}>
              {progress.current.content}
            </Text>
          )}
        </HStack>
      }
      xstyle={xstyle}
      onAnimationEnd={onAnimationEnd}
    >
      <TodoRows entries={todo.entries} />
    </ChatComposerDrawer>
  );
}
