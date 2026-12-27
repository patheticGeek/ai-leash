import type { NavLayout, NavTaskThreads } from "@ai-leash/core/workspace";
import { PhoneSection, RadioRows } from "./PhoneRows";
import { PhoneSheet } from "./PhoneSheet";
import type { ThreadsView } from "./threadRows";

const LAYOUTS: { value: NavLayout; name: string }[] = [
  { value: "project", name: "Grouped by project" },
  { value: "flat", name: "Flat list" },
];

const TASK_THREADS: { value: NavTaskThreads; name: string }[] = [
  { value: "all", name: "Mixed in" },
  { value: "top", name: "Grouped at the top" },
  { value: "hide", name: "Hidden" },
];

// How the threads are listed, and where the board tasks' go: the nav panel's
// filter menu.
export function FilterSheet({
  isOpen,
  onClose,
  view,
  onChange,
}: {
  isOpen: boolean;
  onClose: () => void;
  view: ThreadsView;
  onChange: (view: ThreadsView) => void;
}) {
  return (
    <PhoneSheet isOpen={isOpen} onClose={onClose} title="Filter the nav panel">
      <PhoneSection title="Threads">
        <RadioRows
          label="Threads"
          rows={LAYOUTS}
          value={view.layout}
          onChange={(layout) =>
            onChange({ ...view, layout: layout as NavLayout })
          }
        />
      </PhoneSection>
      <PhoneSection title="Task threads">
        <RadioRows
          label="Task threads"
          rows={TASK_THREADS}
          value={view.taskThreads}
          onChange={(taskThreads) =>
            onChange({ ...view, taskThreads: taskThreads as NavTaskThreads })
          }
        />
      </PhoneSection>
    </PhoneSheet>
  );
}
