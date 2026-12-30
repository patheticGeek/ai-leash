import type { Project } from "@ai-leash/core/types";
import { RemoveProjectDialog as RemoveProjectDialogView } from "@ai-leash/ui/panels";
import { useState } from "react";
import { removeProject } from "../data/projects";
import { withCleanup } from "../lib/withCleanup";

// Confirms the nav panel's "Remove project" (a project group's ⋯ / right-click
// menu) — `removeProject` deletes the project's board and every
// thread in it (board thread and task threads included), with no undo.
export default function RemoveProjectDialog({
  project,
  onClose,
}: {
  project: Project | null;
  onClose: () => void;
}) {
  const [isRemoving, setIsRemoving] = useState(false);

  async function remove() {
    if (!project) return;
    setIsRemoving(true);
    const { id } = project;
    await withCleanup(
      () => removeProject(id),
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
          threadCount: project.threadCount ?? 0,
        }
      }
      isRemoving={isRemoving}
      onCancel={onClose}
      onConfirm={() => void remove()}
    />
  );
}
