import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  shownTasks,
} from "@ai-leash/core/board";
import { taskLabel } from "@ai-leash/core/text";
import type { Board, BoardEpic, BoardTask } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Icon } from "@astryxdesign/core/Icon";
import {
  HStack,
  Layout,
  LayoutContent,
  LayoutFooter,
  StackItem,
  VStack,
} from "@astryxdesign/core/Layout";
import { Text } from "@astryxdesign/core/Text";
import {
  colorVars,
  radiusVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  ArrowRightLeft,
  Ban,
  Check,
  CircleCheck,
  CirclePause,
  SquareArrowOutUpRight,
} from "lucide-react";
import {
  Fragment,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { useUiHost } from "../host";
import { RowFrame } from "../primitives/RowFrame";
import { type RowAction, rowFocusStyles } from "../primitives/rowActions";
import { type RowProps, useRowList } from "../primitives/useRowList";
import { daysText } from "./cards";
import { EpicToken } from "./TaskMeta";
import { tidyGroups } from "./tidyUp";

const styles = stylex.create({
  row: {
    paddingBlock: spacingVars["--spacing-2"],
    paddingInline: spacingVars["--spacing-2"],
    borderRadius: radiusVars["--radius-element"],
  },
  task: {
    cursor: "pointer",
    ":hover": { backgroundColor: colorVars["--color-overlay-hover"] },
  },
  later: { marginBlockStart: spacingVars["--spacing-3"] },
});

// A row whose actions are all in its menu, the first ones as buttons too: the
// mouse's, which aren't tab stops.
function TidyRow({
  rowProps,
  menuLabel,
  actions,
  buttons,
  xstyle,
  onOpen,
  children,
}: {
  rowProps: RowProps;
  menuLabel: string;
  actions: RowAction[];
  buttons: number;
  xstyle?: stylex.StyleXStyles;
  onOpen?: () => void;
  children: ReactNode;
}) {
  return (
    <RowFrame
      rowId={rowProps["data-row-id"]}
      menuLabel={menuLabel}
      actions={actions}
      isMoreAlwaysShown={actions.length > 0}
    >
      {({ actions: more, revealProps }) => (
        <HStack
          {...rowProps}
          {...revealProps}
          gap={3}
          vAlign="center"
          xstyle={[styles.row, rowFocusStyles.ring, xstyle]}
          onClick={(e: MouseEvent) => {
            const isOnControl =
              e.target instanceof Element &&
              e.target.closest("button, [role='menu']");
            if (!isOnControl) onOpen?.();
          }}
        >
          <StackItem size="fill">{children}</StackItem>
          <HStack
            gap={1}
            vAlign="center"
            aria-hidden
            // A click on a button acts without taking focus from the row.
            onMouseDown={(e: MouseEvent) => e.preventDefault()}
          >
            {actions.slice(0, buttons).map(({ id, label, icon, onSelect }) => (
              <Button
                key={id}
                variant={id === "keep" ? "secondary" : "ghost"}
                size="sm"
                tabIndex={-1}
                label={label}
                icon={icon && <Icon icon={icon} size="sm" />}
                onClick={onSelect}
              />
            ))}
          </HStack>
          {more}
        </HStack>
      )}
    </RowFrame>
  );
}

export interface TidyUpDialogProps {
  board: Board | undefined;
  onClose: () => void;
  // Each rejects with the message to show.
  onKeep: (task: BoardTask) => Promise<void>;
  onMove: (task: BoardTask, status: "backlog" | "todo") => Promise<void>;
  onDrop: (task: BoardTask) => Promise<void>;
  onPark: (epic: BoardEpic) => Promise<void>;
  onOpenTask: (task: BoardTask) => void;
}

// Goes through what waits in Todo and Backlog, longest untouched first: each
// task is kept, moved or dropped, which all touch it, so it leaves the list.
// Mounted while open.
export default function TidyUpDialog({
  board,
  onClose,
  onKeep,
  onMove,
  onDrop,
  onPark,
  onOpenTask,
}: TidyUpDialogProps) {
  const { now } = useUiHost();
  const [error, setError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const groups = tidyGroups(shownTasks(board), board?.epics ?? [], now());
  const count = groups.reduce((n, group) => n + group.tasks.length, 0);
  const list = useRowList({
    role: "tree",
    selection: "none",
    ids: groups.flatMap((group) => [
      group.key,
      ...group.tasks.map(({ task }) => task.id),
    ]),
  });

  // The last one takes the list with it.
  const isEmpty = count === 0;
  useEffect(() => {
    if (isEmpty) closeRef.current?.focus();
  }, [isEmpty]);

  const run = (done: Promise<void>) => {
    setError(null);
    done.catch((err) => setError(String(err)));
  };

  return (
    <Dialog
      isOpen
      onOpenChange={(open) => !open && onClose()}
      width={840}
      maxHeight="85dvh"
    >
      <Layout
        header={
          <DialogHeader
            title="Tidy up"
            subtitle={
              isEmpty
                ? "Tasks in Todo and Backlog that nobody touched for a day or more."
                : `${count} ${count === 1 ? "task" : "tasks"} in Todo and Backlog, longest untouched first. One you keep leaves this list.`
            }
            onOpenChange={onClose}
          />
        }
        content={
          <LayoutContent>
            <VStack gap={3}>
              {error && (
                <Banner
                  status="error"
                  title="Couldn't change the task"
                  description={error}
                />
              )}
              {isEmpty ? (
                <EmptyState
                  isCompact
                  icon={<Icon icon={CircleCheck} size="lg" color="secondary" />}
                  title="All looked at"
                  description="Nothing has been waiting for longer than a day."
                />
              ) : (
                <VStack
                  {...list.listProps}
                  aria-label="Tasks to look at"
                  gap={1}
                >
                  {groups.map(({ key, epic, tasks }, i) => (
                    <Fragment key={key}>
                      <TidyRow
                        rowProps={list.getRowProps(key, {
                          label: epic?.title ?? "No epic",
                          posInSet: i + 1,
                          setSize: groups.length,
                          level: 1,
                          hasMenu: epic !== undefined,
                        })}
                        menuLabel="Epic actions"
                        buttons={1}
                        actions={
                          epic
                            ? [
                                {
                                  id: "park",
                                  label: "Park epic",
                                  icon: CirclePause,
                                  onSelect: () => run(onPark(epic)),
                                },
                              ]
                            : []
                        }
                        xstyle={i > 0 && styles.later}
                      >
                        <HStack>
                          {epic ? (
                            <EpicToken epic={epic} size="md" />
                          ) : (
                            <Text color="secondary">No epic</Text>
                          )}
                        </HStack>
                      </TidyRow>
                      {tasks.map(({ task, days }, at) => {
                        const to = task.status === "todo" ? "backlog" : "todo";
                        return (
                          <TidyRow
                            key={task.id}
                            rowProps={list.getRowProps(task.id, {
                              label: task.title,
                              posInSet: at + 1,
                              setSize: tasks.length,
                              level: 2,
                              hasMenu: true,
                            })}
                            menuLabel="Task actions"
                            buttons={3}
                            actions={[
                              {
                                id: "keep",
                                label: "Keep",
                                icon: Check,
                                onSelect: () => run(onKeep(task)),
                              },
                              {
                                id: "move",
                                label: `To ${STATUS_LABELS[to]}`,
                                icon: ArrowRightLeft,
                                onSelect: () => run(onMove(task, to)),
                              },
                              {
                                id: "drop",
                                label: "Drop",
                                icon: Ban,
                                onSelect: () => run(onDrop(task)),
                              },
                              {
                                id: "open",
                                label: "Open",
                                icon: SquareArrowOutUpRight,
                                isSeparated: true,
                                onSelect: () => onOpenTask(task),
                              },
                            ]}
                            xstyle={styles.task}
                            onOpen={() => onOpenTask(task)}
                          >
                            <VStack>
                              <Text maxLines={2}>{task.title}</Text>
                              <Text type="supporting" color="secondary">
                                {[
                                  taskLabel(task),
                                  STATUS_LABELS[task.status],
                                  PRIORITY_LABELS[task.priority],
                                  `untouched for ${daysText(days)}`,
                                ].join(" · ")}
                              </Text>
                            </VStack>
                          </TidyRow>
                        );
                      })}
                    </Fragment>
                  ))}
                </VStack>
              )}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={4} hAlign="between" vAlign="center">
              <Text type="supporting" color="secondary">
                Dropped tasks go to Done, marked Dropped.
              </Text>
              <Button
                ref={closeRef}
                variant="secondary"
                label="Close"
                onClick={onClose}
              />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
