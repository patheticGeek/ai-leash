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
      <PhoneNote>{todoSummary(todoProgress(todo.items))}</PhoneNote>
      <PhoneRows
        label="To-dos"
        onActivate={() => {}}
        rows={todo.items.map(({ text, status }, i) => ({
          id: String(i),
          label: text,
          // In full, however long.
          title: <Text>{text}</Text>,
          startContent: <PlanItemIcon status={status} />,
        }))}
      />
    </PhoneSheet>
  );
}
