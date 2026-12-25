import {
  type TodoList,
  todoProgress,
  todoSummary,
} from "@ai-leash/core/transcript";
import { Text } from "@astryxdesign/core/Text";
import { PlanItemIcon } from "../thread/ToolDetail";
import { PhoneNote, PhoneRows } from "./PhoneRows";
import { PhoneSheet } from "./PhoneSheet";

// The agent's to-do list, which the desktop has in a drawer over its message box
// (`TodoDrawer`). It's there to read: a tap does nothing.
export function TodoSheet({
  isOpen,
  onClose,
  todo,
}: {
  isOpen: boolean;
  onClose: () => void;
  todo: TodoList;
}) {
  return (
    <PhoneSheet isOpen={isOpen} onClose={onClose} title="To-dos">
      <PhoneNote>{todoSummary(todoProgress(todo.entries))}</PhoneNote>
      <PhoneRows
        label="To-dos"
        onActivate={() => {}}
        rows={todo.entries.map(({ content, status }, i) => ({
          id: String(i),
          label: content,
          // In full, however long.
          title: <Text>{content}</Text>,
          startContent: <PlanItemIcon status={status} />,
        }))}
      />
    </PhoneSheet>
  );
}
