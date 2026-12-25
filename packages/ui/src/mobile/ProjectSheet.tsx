import type { NewThreadProject } from "@ai-leash/core/remote";
import { Icon } from "@astryxdesign/core/Icon";
import { Check, Folder, MessageSquare } from "lucide-react";
import { PhoneDivider, PhoneNote, PhoneRows, PhoneSection } from "./PhoneRows";
import { PhoneSheet } from "./PhoneSheet";

const NO_PROJECT = "\0no-project";

const Picked = () => <Icon icon={Check} size="lg" color="primary" />;

export interface ProjectSheetProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  projects: readonly NewThreadProject[];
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
    (a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0),
  );
  return (
    <PhoneSheet
      isOpen={isOpen}
      onClose={() => onOpenChange(false)}
      title="Project"
    >
      {/* As the desktop's picker: "No project" first, then the latest. */}
      <PhoneRows
        label="Project"
        rows={[
          {
            id: NO_PROJECT,
            label: "No project",
            description: "A thread in your home folder",
            icon: MessageSquare,
            endContent: projectId === null && <Picked />,
          },
        ]}
        selectedId={projectId === null ? NO_PROJECT : null}
        onActivate={() => pick(null)}
      />
      {latestFirst.length > 0 && (
        <>
          <PhoneDivider />
          <PhoneSection title="Recent projects">
            <PhoneRows
              label="Recent projects"
              rows={latestFirst.map(({ id, name, path }) => ({
                id,
                label: name,
                description: path,
                icon: Folder,
                endContent: id === projectId && <Picked />,
              }))}
              selectedId={projectId}
              onActivate={pick}
            />
          </PhoneSection>
        </>
      )}
      <PhoneNote>Projects are added on your computer.</PhoneNote>
    </PhoneSheet>
  );
}
