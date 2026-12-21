import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { useState } from "react";
import { useThreads } from "../data/threads";
import { withCleanup } from "../lib/withCleanup";
import { type RecentProject, useAppStore } from "../store";

// Confirms the nav panel's "Remove project" (a project group's ⋯ / right-click
// menu) — `removeProject` deletes the project's board and every
// thread in it (board thread and task threads included), with no undo.
// The folder itself is left alone.
export default function RemoveProjectDialog({
  project,
  onClose,
}: {
  project: RecentProject | null;
  onClose: () => void;
}) {
  const removeProject = useAppStore((s) => s.removeProject);
  const allThreads = useThreads();
  const [removing, setRemoving] = useState(false);
  const count = project
    ? allThreads.filter((c) => c.projectRoot === project.path).length
    : 0;
  const threads =
    count === 0
      ? ""
      : ` and its ${count === 1 ? "thread" : `${count} threads`}`;

  async function remove() {
    if (!project) return;
    setRemoving(true);
    const path = project.path;
    await withCleanup(
      () => removeProject(path),
      () => {
        setRemoving(false);
        onClose();
      },
    );
  }

  return (
    <AlertDialog
      isOpen={!!project}
      onOpenChange={(open) => {
        if (!open && !removing) onClose();
      }}
      title="Remove project?"
      description={`“${project?.name ?? ""}” will be removed from AI Leash, and its board${threads} will be deleted for good. Files on disk aren't touched.`}
      actionLabel="Remove project"
      isActionLoading={removing}
      onAction={() => void remove()}
    />
  );
}
