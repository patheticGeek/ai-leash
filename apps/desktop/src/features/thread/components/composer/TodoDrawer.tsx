import { ChatComposerDrawer } from "@astryxdesign/core/Chat";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { ListChecks } from "lucide-react";
import type { AnimationEvent } from "react";
import {
  type TodoList,
  todoProgress,
  todoSummary,
} from "../../../../lib/threadPlans";
import { PlanDetail } from "../messages/ToolDetail";

const styles = stylex.create({
  // The summary takes the row and cuts the current item, not the count.
  summary: { minWidth: 0 },
  count: { flexShrink: 0 },
  // A long list scrolls inside the drawer, so the message box stays put.
  list: { maxHeight: "40vh", overflowY: "auto", width: "100%" },
});

// The agent's to-do list, pinned above the message box as one of its
// drawers (`ChatComposerDrawer`): collapsed, a live one-line bar — "2 of 5
// done" and the item it's on — that expands to the checklist, each item
// with its status as its icon. Unlike the other drawers it starts
// collapsed: it's there to glance at while the agent works, and it updates
// in place as the agent ticks items off. `ThreadComposer` shows it while the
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
      <VStack xstyle={styles.list}>
        <PlanDetail plan={{ kind: "items", entries: todo.entries }} />
      </VStack>
    </ChatComposerDrawer>
  );
}
