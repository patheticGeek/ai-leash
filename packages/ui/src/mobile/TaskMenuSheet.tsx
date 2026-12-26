import {
  type BoardColumn,
  STATUS_LABELS,
  TASK_STATUSES,
} from "@ai-leash/core/board";
import { taskLabel } from "@ai-leash/core/text";
import type { BoardTask } from "@ai-leash/core/types";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Icon } from "@astryxdesign/core/Icon";
import { VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import {
  AtSign,
  type LucideIcon,
  MessageSquare,
  Play,
  SquareArrowOutUpRight,
} from "lucide-react";
import { isStartable } from "../board/cards";
import { STATUS_DOT } from "../board/taskColors";
import { PanelRows } from "../panels/PanelRows";
import { SheetPart } from "./SheetPart";

export interface TaskMenuSheetProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  task: BoardTask | null;
  // Why it can't be started or moved from here. Those rows aren't there then.
  cannotChange?: string;
  // The computer is at one of these.
  isWorking: boolean;
  onOpen: (task: BoardTask) => void;
  onStart: (task: BoardTask) => void;
  onOpenThread: (threadId: string) => void;
  // Left out when no message can be written from here.
  onMentionThread?: (threadId: string) => void;
  // At the end of that column.
  onMove: (task: BoardTask, status: BoardColumn) => void;
}

// What can be done with a card, from its ⋯: the desktop's menu. Moving it to
// another column is only in here, as a phone shows one at a time.
export function TaskMenuSheet({
  isOpen,
  onOpenChange,
  task,
  ...menu
}: TaskMenuSheetProps) {
  return (
    <BottomSheet
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      label="Task actions"
      height="hug"
    >
      {task && <Menu task={task} {...menu} />}
    </BottomSheet>
  );
}

function Menu({
  task,
  cannotChange,
  isWorking,
  onOpen,
  onStart,
  onOpenThread,
  onMentionThread,
  onMove,
}: Omit<TaskMenuSheetProps, "isOpen" | "onOpenChange" | "task"> & {
  task: BoardTask;
}) {
  const { threadId } = task;
  const row = (
    id: string,
    label: string,
    icon: LucideIcon,
    run: () => void,
    description?: string,
  ) => ({ id, label, icon, run, description });
  const rows = [
    row("open", "Open", SquareArrowOutUpRight, () => onOpen(task)),
    ...(!cannotChange && isStartable(task)
      ? [row("start", "Start", Play, () => onStart(task))]
      : []),
    ...(threadId
      ? [
          row("thread", "Open its thread", MessageSquare, () =>
            onOpenThread(threadId),
          ),
        ]
      : []),
    ...(threadId && onMentionThread
      ? [
          row(
            "mention",
            "Mention in thread",
            AtSign,
            () => onMentionThread(threadId),
            "In a message to the project thread",
          ),
        ]
      : []),
  ];
  return (
    <VStack gap={4}>
      <VStack gap={0}>
        <Text type="label">{taskLabel(task.number)}</Text>
        <Text type="supporting" color="secondary" maxLines={2}>
          {task.title}
        </Text>
      </VStack>
      <PanelRows
        label="Task actions"
        isInset={false}
        rows={rows.map(({ id, label, icon, description }) => ({
          id,
          label,
          description,
          startContent: <Icon icon={icon} color="secondary" />,
          isDisabled: isWorking,
        }))}
        onActivate={(id) => rows.find((r) => r.id === id)?.run()}
      />
      {cannotChange ? (
        <Text type="supporting" color="secondary">
          {cannotChange}
        </Text>
      ) : (
        <SheetPart label="Move to">
          <PanelRows
            label="Move to"
            isInset={false}
            rows={TASK_STATUSES.filter((s) => s !== task.status).map(
              (status) => ({
                id: status,
                label: STATUS_LABELS[status],
                startContent: (
                  <StatusDot
                    variant={STATUS_DOT[status]}
                    label={STATUS_LABELS[status]}
                  />
                ),
                isDisabled: isWorking,
              }),
            )}
            onActivate={(status) => onMove(task, status as BoardColumn)}
          />
        </SheetPart>
      )}
    </VStack>
  );
}
