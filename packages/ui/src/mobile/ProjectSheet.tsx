import type { ListedProject } from "@ai-leash/core/remote";
import { PhoneNote, RadioRows } from "./PhoneRows";
import { PhoneSheet } from "./PhoneSheet";

const NO_PROJECT = "\0no-project";

export interface ProjectSheetProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  projects: readonly ListedProject[];
  // Null for no project.
  projectId: string | null;
  onChange: (projectId: string | null) => void;
}

// Which project a new thread is for: the computer's, the last one used there
// first. They're added there too.
export function ProjectSheet({
  isOpen,
  onOpenChange,
  projects,
  projectId,
  onChange,
}: ProjectSheetProps) {
  const pick = (id: string | null) => {
    onChange(id);
    onOpenChange(false);
  };
  const latestFirst = [...projects].sort(
    (a, b) => b.lastOpenedAt - a.lastOpenedAt,
  );
  return (
    <PhoneSheet
      isOpen={isOpen}
      onClose={() => onOpenChange(false)}
      title="Project"
    >
      <RadioRows
        label="Project"
        // As the desktop's picker: "No project" first, then the latest.
        rows={[
          {
            value: NO_PROJECT,
            name: "No project",
            description: "A thread in your home folder",
          },
          ...latestFirst.map(({ id, name, rootPath }) => ({
            value: id,
            name,
            description: rootPath,
          })),
        ]}
        value={projectId ?? NO_PROJECT}
        onChange={(id) => pick(id === NO_PROJECT ? null : id)}
      />
      <PhoneNote>Projects are added on your computer.</PhoneNote>
    </PhoneSheet>
  );
}
