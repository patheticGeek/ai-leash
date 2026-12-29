import { STATUS_LABELS } from "@ai-leash/core/board";
import { type NamedTask, taskLabel } from "@ai-leash/core/text";
import type { TaskStatus } from "@ai-leash/core/types";
import { Icon } from "@astryxdesign/core/Icon";
import { Item } from "@astryxdesign/core/Item";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { focusVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { Square, SquareCheck } from "lucide-react";
import { rowFocusStyles } from "../primitives/rowActions";
import { useRowList } from "../primitives/useRowList";

const styles = stylex.create({
  // The list scrolls and clips, so the ring sits inside the row.
  row: { outlineOffset: `calc(-1 * ${focusVars["--focus-outline-width"]})` },
});

export interface ChecklistTask extends NamedTask {
  id: string;
  title: string;
  // Left out where they're all the same.
  status?: TaskStatus;
  // What to know before ticking it.
  warning?: string;
  // Its box stays as it is, and why.
  lockedBy?: string;
}

// What's said of one under its title.
export function ChecklistTaskAbout({ task }: { task: ChecklistTask }) {
  const { status, warning, lockedBy } = task;
  const about = [
    taskLabel(task),
    ...(status ? [STATUS_LABELS[status]] : []),
    ...(lockedBy ? [lockedBy] : []),
  ];
  return (
    <Text type="supporting" color="secondary">
      {about.join(" · ")}
      {warning && (
        <>
          {" · "}
          <Text type="supporting" color="primary">
            {warning}
          </Text>
        </>
      )}
    </Text>
  );
}

// Tasks to tick, one tab stop with the arrows inside. Enter, Space and a click
// tick the row.
export function TaskChecklist({
  label,
  tasks,
  ticked,
  onTick,
}: {
  label: string;
  tasks: readonly ChecklistTask[];
  ticked: ReadonlySet<string>;
  onTick: (taskId: string, isTicked: boolean) => void;
}) {
  const { listProps, getRowProps } = useRowList({
    ids: tasks.map((task) => task.id),
    selection: "none",
  });
  return (
    <VStack {...listProps} aria-label={label} aria-multiselectable gap={0.5}>
      {tasks.map((task, i) => {
        const isTicked = ticked.has(task.id);
        const { lockedBy } = task;
        return (
          <Item
            key={task.id}
            {...getRowProps(task.id, {
              label: task.title,
              posInSet: i + 1,
              setSize: tasks.length,
              isDisabled: lockedBy !== undefined,
            })}
            aria-checked={isTicked}
            density="compact"
            align="first-line"
            startContent={
              <Icon
                icon={isTicked ? SquareCheck : Square}
                size="sm"
                color={isTicked && !lockedBy ? "primary" : "secondary"}
              />
            }
            label={<Text type="inherit">{task.title}</Text>}
            description={<ChecklistTaskAbout task={task} />}
            onClick={() => {
              if (!lockedBy) onTick(task.id, !isTicked);
            }}
            xstyle={[rowFocusStyles.ring, styles.row]}
          />
        );
      })}
    </VStack>
  );
}
