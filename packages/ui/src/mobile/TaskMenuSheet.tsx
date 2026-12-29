import {
  type BoardColumn,
  STATUS_LABELS,
  TASK_STATUSES,
} from "@ai-leash/core/board";
import { taskLabel } from "@ai-leash/core/text";
import type { BoardTask } from "@ai-leash/core/types";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import {
  ArrowRightLeft,
  AtSign,
  Ban,
  ExternalLink,
  MessageSquare,
  Play,
  SquareArrowOutUpRight,
} from "lucide-react";
import { isStartable, taskPlaces } from "../board/cards";
import { STATUS_DOT } from "../board/taskColors";
import { useUiHost } from "../host";
import type { BoardSheet } from "./boardSheets";
import {
  PhoneDivider,
  PhoneNote,
  type PhoneRow,
  PhoneRows,
  RadioRows,
} from "./PhoneRows";
import { type OnSheetChange, PhoneSheet } from "./PhoneSheet";
import { useLastShown } from "./useLastShown";

export interface TaskMenuSheetProps {
  // Whichever is open on the board: closed when it's neither of its pages.
  sheet: BoardSheet | null;
  onSheetChange: OnSheetChange<BoardSheet>;
  task: BoardTask;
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
  // Left out when the computer knows no dropped tasks.
  onDrop?: (task: BoardTask) => void;
}

// What can be done with a card, from its ⋮: the desktop's menu. Moving it to
// another column is only in here, on a page of its own, as a phone shows one
// column at a time.
export function TaskMenuSheet({
  sheet,
  onSheetChange,
  task,
  cannotChange,
  isWorking,
  onOpen,
  onStart,
  onOpenThread,
  onMentionThread,
  onMove,
  onDrop,
}: TaskMenuSheetProps) {
  const open = sheet === "card" || sheet === "move" ? sheet : null;
  const isMove = useLastShown(open) === "move";
  const { openExternal } = useUiHost();
  const { threadId } = task;
  const rows: (PhoneRow & { run: () => void })[] = [
    {
      id: "open",
      label: "Open",
      icon: SquareArrowOutUpRight,
      run: () => onOpen(task),
    },
    ...(!cannotChange && isStartable(task)
      ? [
          {
            id: "start",
            label: "Start",
            icon: Play,
            run: () => onStart(task),
          },
        ]
      : []),
    ...(threadId
      ? [
          {
            id: "thread",
            label: "Open its thread",
            icon: MessageSquare,
            run: () => onOpenThread(threadId),
          },
        ]
      : []),
    ...(threadId && onMentionThread
      ? [
          {
            id: "mention",
            label: "Mention in thread",
            description: "In a message to the project thread",
            icon: AtSign,
            run: () => onMentionThread(threadId),
          },
        ]
      : []),
    ...taskPlaces(task).map(({ url, ...place }) => ({
      ...place,
      icon: ExternalLink,
      run: () => openExternal(url),
    })),
  ];
  return (
    <PhoneSheet
      isOpen={open !== null}
      onClose={() => onSheetChange(null, true)}
      title={isMove ? "Move to" : `${taskLabel(task)}: ${task.title}`}
      onBack={isMove ? () => onSheetChange(null) : undefined}
    >
      {isMove ? (
        <RadioRows
          label="Move to"
          value={task.status}
          rows={TASK_STATUSES.map((status) => ({
            value: status,
            name: STATUS_LABELS[status],
            endContent: (
              <StatusDot
                variant={STATUS_DOT[status]}
                label={STATUS_LABELS[status]}
                aria-hidden
              />
            ),
            isDisabled: isWorking,
          }))}
          onChange={(status) => {
            if (status === task.status) onSheetChange(null, true);
            else onMove(task, status as BoardColumn);
          }}
        />
      ) : (
        <>
          <PhoneRows
            label="Task actions"
            rows={rows.map(({ run: _, ...row }) => ({
              ...row,
              isDisabled: isWorking,
            }))}
            onActivate={(id) => rows.find((r) => r.id === id)?.run()}
          />
          {cannotChange ? (
            <PhoneNote>{cannotChange}</PhoneNote>
          ) : (
            <>
              <PhoneDivider />
              <PhoneRows
                label="Move task"
                rows={[
                  {
                    id: "move",
                    label: "Move to",
                    value: STATUS_LABELS[task.status],
                    icon: ArrowRightLeft,
                    hasChevron: true,
                    isDisabled: isWorking,
                  },
                  ...(onDrop && task.status !== "done"
                    ? [
                        {
                          id: "drop",
                          label: "Drop",
                          description: "To Done, marked Dropped",
                          icon: Ban,
                          isDisabled: isWorking,
                        },
                      ]
                    : []),
                ]}
                onActivate={(id) =>
                  id === "drop" ? onDrop?.(task) : onSheetChange("move")
                }
              />
            </>
          )}
        </>
      )}
    </PhoneSheet>
  );
}
