import { STATUS_LABELS, shownTasks } from "@ai-leash/core/board";
import { taskLabel } from "@ai-leash/core/text";
import type { Board, BoardEpic, BoardTask } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import {
  ArrowRightLeft,
  Ban,
  Check,
  CircleCheck,
  CirclePause,
  SquareArrowOutUpRight,
} from "lucide-react";
import { daysText } from "../board/cards";
import { EpicToken, PriorityBadge } from "../board/TaskMeta";
import { tidyGroups } from "../board/tidyUp";
import { useUiHost } from "../host";
import { PanelEmptyState } from "../panels/PanelStates";
import { PhoneDivider, PhoneRows } from "./PhoneRows";
import { PhoneSheet, SheetForm } from "./PhoneSheet";

export interface TidyUpActions {
  onKeep: (task: BoardTask) => void;
  onMove: (task: BoardTask, status: "backlog" | "todo") => void;
  onDrop: (task: BoardTask) => void;
  onPark: (epic: BoardEpic) => void;
  onOpen: (task: BoardTask) => void;
  // The computer is at one of these.
  isWorking: boolean;
  // Why the last one wasn't done.
  error: string | null;
}

// The desktop's `TidyUpDialog`, a task at a time: whatever is done with it
// touches it, so the next one takes its place.
export function TidyUpSheet({
  isOpen,
  onClose,
  onBack,
  board,
  onKeep,
  onMove,
  onDrop,
  onPark,
  onOpen,
  isWorking,
  error,
}: TidyUpActions & {
  isOpen: boolean;
  onClose: () => void;
  onBack: () => void;
  board: Board | null;
}) {
  const { now } = useUiHost();
  const groups = tidyGroups(shownTasks(board), board?.epics ?? [], now());
  const count = groups.reduce((n, group) => n + group.tasks.length, 0);
  const [group] = groups;
  const next = group?.tasks[0];
  const epic = group?.epic;
  return (
    <PhoneSheet
      isOpen={isOpen}
      onClose={onClose}
      onBack={onBack}
      title="Tidy up"
      top={
        <Text type="supporting" color="secondary">
          {next
            ? `${count} ${count === 1 ? "task" : "tasks"} in Todo and Backlog, longest untouched first.`
            : "Tasks in Todo and Backlog that nobody touched for a day or more."}
        </Text>
      }
    >
      {error && (
        <SheetForm>
          <Banner
            status="error"
            collapsible={false}
            title="Couldn't change the task"
            description={error}
          />
        </SheetForm>
      )}
      {next ? (
        <>
          <About epic={epic} {...next} />
          <PhoneDivider />
          <Actions
            task={next.task}
            isDisabled={isWorking}
            onKeep={onKeep}
            onMove={onMove}
            onDrop={onDrop}
            onOpen={onOpen}
          />
          {epic && (
            <>
              <PhoneDivider />
              <PhoneRows
                label="Epic actions"
                rows={[
                  {
                    id: "park",
                    label: "Park epic",
                    description: `Takes ${epic.title} off the board for now`,
                    icon: CirclePause,
                    isDisabled: isWorking,
                  },
                ]}
                onActivate={() => onPark(epic)}
              />
            </>
          )}
        </>
      ) : (
        <PanelEmptyState
          icon={CircleCheck}
          title="All looked at"
          description="Nothing has been waiting for longer than a day."
        />
      )}
    </PhoneSheet>
  );
}

function About({
  epic,
  task,
  days,
}: {
  epic: BoardEpic | undefined;
  task: BoardTask;
  days: number;
}) {
  return (
    <SheetForm>
      <VStack gap={2}>
        <Text as="h3">{task.title}</Text>
        <Text type="supporting" color="secondary">
          {[
            taskLabel(task),
            STATUS_LABELS[task.status],
            `untouched for ${daysText(days)}`,
          ].join(" · ")}
        </Text>
        <HStack gap={2} align="center">
          <PriorityBadge priority={task.priority} />
          {epic && <EpicToken epic={epic} size="md" />}
        </HStack>
      </VStack>
    </SheetForm>
  );
}

function Actions({
  task,
  isDisabled,
  onKeep,
  onMove,
  onDrop,
  onOpen,
}: Pick<TidyUpActions, "onKeep" | "onMove" | "onDrop" | "onOpen"> & {
  task: BoardTask;
  isDisabled: boolean;
}) {
  const to = task.status === "todo" ? "backlog" : "todo";
  const rows = [
    {
      id: "keep",
      label: "Keep",
      icon: Check,
      run: () => onKeep(task),
    },
    {
      id: "move",
      label: `To ${STATUS_LABELS[to]}`,
      icon: ArrowRightLeft,
      run: () => onMove(task, to),
    },
    {
      id: "drop",
      label: "Drop",
      description: "To Done, marked Dropped",
      icon: Ban,
      run: () => onDrop(task),
    },
    {
      id: "open",
      label: "Open",
      icon: SquareArrowOutUpRight,
      run: () => onOpen(task),
    },
  ];
  return (
    <PhoneRows
      label="Task actions"
      rows={rows.map(({ run: _, ...row }) => ({ ...row, isDisabled }))}
      onActivate={(id) => rows.find((row) => row.id === id)?.run()}
    />
  );
}
