import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  TASK_PRIORITIES,
  TASK_SIZES,
  TASK_STATUSES,
} from "@ai-leash/core/board";
import type { BoardEpic, TaskPriority, TaskSize } from "@ai-leash/core/types";
import { HStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { Flag, Layers, Scale, SquareKanban } from "lucide-react";
import { EpicToken, PriorityBadge } from "../board/TaskMeta";
import { STATUS_DOT } from "../board/taskColors";
import type { TaskFields } from "../board/taskModal";
import { TASK_FIELD_SHEETS, type TaskFieldSheet } from "./boardSheets";
import { PhoneFacts } from "./PhoneFacts";
import { PhoneNote, PhoneRows, RadioRows } from "./PhoneRows";
import { PhoneSheet } from "./PhoneSheet";
import { useLastShown } from "./useLastShown";

const NAMES: Record<TaskFieldSheet, string> = {
  status: "Status",
  priority: "Priority",
  size: "Size",
  epic: "Epic",
};
const ICONS = {
  status: SquareKanban,
  priority: Flag,
  size: Scale,
  epic: Layers,
};
const NONE = "\0none";

// Where a task is on the board, a row each with what's picked at its end. Each
// opens a sheet to pick another (`TaskFieldSheets`).
export function TaskFieldRows({
  value,
  epics,
  onOpen,
}: {
  value: TaskFields;
  epics: readonly BoardEpic[];
  // Left out, they can only be looked at.
  onOpen?: (field: TaskFieldSheet) => void;
}) {
  const status = STATUS_LABELS[value.status];
  const epic = epics.find((e) => e.id === value.epicId);
  const shown = {
    status: {
      text: status,
      content: (
        <HStack gap={2} align="center">
          <StatusDot
            variant={STATUS_DOT[value.status]}
            label={status}
            aria-hidden
          />
          <Text color="secondary">{status}</Text>
        </HStack>
      ),
    },
    priority: value.priority && {
      text: PRIORITY_LABELS[value.priority],
      content: <PriorityBadge priority={value.priority} />,
    },
    size: value.size && {
      text: value.size.toUpperCase(),
      content: <Text color="secondary">{value.size.toUpperCase()}</Text>,
    },
    epic: epic && {
      text: epic.title,
      content: <EpicToken epic={epic} size="md" />,
    },
  };
  if (!onOpen) {
    return (
      <PhoneFacts
        label="Task fields"
        facts={TASK_FIELD_SHEETS.map((field) => ({
          name: NAMES[field],
          value: shown[field]?.content,
        }))}
      />
    );
  }
  return (
    <PhoneRows
      label="Task fields"
      rows={TASK_FIELD_SHEETS.map((field) => ({
        id: field,
        label: `${NAMES[field]}: ${shown[field]?.text ?? "None"}`,
        title: NAMES[field],
        icon: ICONS[field],
        endContent: shown[field]?.content ?? (
          <Text color="secondary">None</Text>
        ),
        hasChevron: true,
      }))}
      onActivate={(field) => onOpen(field as TaskFieldSheet)}
    />
  );
}

// What `TaskFieldRows` opens: a list to pick from, which applies it and closes.
export function TaskFieldSheets({
  sheet,
  onClose,
  value,
  onChange,
  epics,
  canClearPriority,
}: {
  // Whichever is open on the screen: closed when it's none of these.
  sheet: string | null;
  onClose: () => void;
  value: TaskFields;
  // Closes the sheet, too.
  onChange: (patch: Partial<TaskFields>) => void;
  epics: readonly BoardEpic[];
  // Only while it's drafted: a task on the board always has one.
  canClearPriority: boolean;
}) {
  const open = TASK_FIELD_SHEETS.find((field) => field === sheet) ?? null;
  const field = useLastShown(open) ?? "status";
  const none = { value: NONE, name: "None" };
  const orNull = <T extends string>(picked: string) =>
    picked === NONE ? null : (picked as T);
  const selectable = epics.filter(
    (e) => !e.isArchived || e.id === value.epicId,
  );
  const picker = {
    status: () => (
      <RadioRows
        label="Status"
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
        }))}
        value={value.status}
        onChange={(picked) =>
          onChange({ status: picked as TaskFields["status"] })
        }
      />
    ),
    priority: () => (
      <RadioRows
        label="Priority"
        rows={[
          ...TASK_PRIORITIES.map((priority) => ({
            value: priority as string,
            name: PRIORITY_LABELS[priority],
            title: <PriorityBadge priority={priority} />,
          })),
          ...(canClearPriority ? [none] : []),
        ]}
        value={value.priority ?? NONE}
        onChange={(picked) =>
          onChange({ priority: orNull<TaskPriority>(picked) })
        }
      />
    ),
    size: () => (
      <RadioRows
        label="Size"
        rows={[
          ...TASK_SIZES.map((size) => ({
            value: size as string,
            name: size.toUpperCase(),
          })),
          none,
        ]}
        value={value.size ?? NONE}
        onChange={(picked) => onChange({ size: orNull<TaskSize>(picked) })}
      />
    ),
    epic: () => (
      <>
        <RadioRows
          label="Epic"
          rows={[
            ...selectable.map((epic) => ({
              value: epic.id,
              name: epic.title,
              title: <EpicToken epic={epic} size="md" />,
            })),
            none,
          ]}
          value={value.epicId ?? NONE}
          onChange={(picked) => onChange({ epicId: orNull(picked) })}
        />
        {selectable.length === 0 && (
          <PhoneNote>No epics yet — add them from the board's Epics</PhoneNote>
        )}
      </>
    ),
  };
  return (
    <PhoneSheet isOpen={open !== null} onClose={onClose} title={NAMES[field]}>
      {picker[field]()}
    </PhoneSheet>
  );
}
