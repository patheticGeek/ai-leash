import { Text } from "@astryxdesign/core/Text";
import { type ChecklistTask, ChecklistTaskAbout } from "../board/TaskChecklist";
import { type CheckRow, CheckRows } from "./PhoneRows";

// The desktop's `TaskChecklist` for a finger.
export function TaskCheckRows({
  tasks,
  buttonsOf,
  ...list
}: {
  label: string;
  tasks: readonly ChecklistTask[];
  ticked: ReadonlySet<string>;
  onTick: (taskId: string, isTicked: boolean) => void;
  buttonsOf?: (taskId: string) => CheckRow["buttons"];
}) {
  return (
    <CheckRows
      {...list}
      rows={tasks.map((task) => ({
        id: task.id,
        label: task.title,
        title: <Text maxLines={2}>{task.title}</Text>,
        description: <ChecklistTaskAbout task={task} />,
        // What it would lose is there to be read.
        descriptionLines: task.warning ? 6 : undefined,
        buttons: buttonsOf?.(task.id),
      }))}
    />
  );
}
