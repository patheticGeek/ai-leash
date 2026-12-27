import type { NavListProject } from "@ai-leash/core/workspace";
import { RemoveProjectDialog as RemoveProjectDialogView } from "@ai-leash/ui/panels";
import { useState } from "react";
import { useProject } from "../data/projects";
import { withCleanup } from "../lib/withCleanup";
import { useAppStore } from "../store";

// Confirms the nav panel's "Remove project" (a project group's ⋯ / right-click
// menu) — `removeProject` deletes the project's board and every
// thread in it (board thread and task threads included), with no undo.
export default function RemoveProjectDialog({
  project,
  onClose,
}: {
  project: NavListProject | null;
  onClose: () => void;
}) {
  const removeProject = useAppStore((s) => s.removeProject);
  const threadCount = useProject(project?.path)?.threadCount ?? 0;
  const [isRemoving, setIsRemoving] = useState(false);

  async function remove() {
    if (!project) return;
    setIsRemoving(true);
    const path = project.path;
    await withCleanup(
      () => removeProject(path),
      () => {
        setIsRemoving(false);
        onClose();
      },
    );
  }

  return (
    <RemoveProjectDialogView
      project={
        project && {
          name: project.name,
          threadCount,
        }
      }
      isRemoving={isRemoving}
      onCancel={onClose}
      onConfirm={() => void remove()}
    />
  );
}
