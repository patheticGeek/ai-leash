import type { NewThreadProject } from "@ai-leash/core/remote";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { CheckRows } from "./CheckRows";

const NO_PROJECT = "\0no-project";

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
    <BottomSheet
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      label="Project"
      height="hug"
    >
      <VStack gap={4}>
        <Text type="label">Project</Text>
        <CheckRows
          label="Without a project"
          rows={[
            {
              value: NO_PROJECT,
              name: "No project",
              description: "A thread in your home folder",
            },
          ]}
          value={projectId ?? NO_PROJECT}
          onChange={() => pick(null)}
        />
        {projects.length > 0 && (
          <VStack gap={2}>
            <Text type="label">Recent projects</Text>
            <CheckRows
              label="Recent projects"
              rows={latestFirst.map(({ id, name, path }) => ({
                value: id,
                name,
                description: path,
              }))}
              value={projectId ?? undefined}
              onChange={pick}
            />
          </VStack>
        )}
        <Text type="supporting" color="secondary">
          Projects are added on your computer.
        </Text>
      </VStack>
    </BottomSheet>
  );
}
