import type { BoardTask, LinkedTask } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Layout, LayoutContent } from "@astryxdesign/core/Layout";
import { VStack } from "@astryxdesign/core/Stack";
import { TextInput } from "@astryxdesign/core/TextInput";
import { useState } from "react";
import { findLinkable } from "./linkableTasks";
import { TaskChecklist } from "./TaskChecklist";

export interface LinkedTasksDialogProps {
  threadTitle: string;
  linked: readonly LinkedTask[];
  // The task the thread was started for, which stays linked.
  ownTaskId?: string;
  // The board's; undefined while they load.
  tasks: readonly BoardTask[] | undefined;
  // Rejects with the message to show.
  onLink: (taskId: string, isLinked: boolean) => Promise<void>;
  onClose: () => void;
}

// Which tasks a thread works on. Each is saved as it's ticked. Mounted while
// open.
export default function LinkedTasksDialog({
  threadTitle,
  linked,
  ownTaskId,
  tasks,
  onLink,
  onClose,
}: LinkedTasksDialogProps) {
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [first] = useState(() => new Set(linked.map((task) => task.id)));
  const found = findLinkable({ query, linked, tasks, first, ownTaskId });
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => !open && onClose()}
      width={576}
      maxHeight="85dvh"
    >
      <Layout
        header={
          <DialogHeader
            title="Linked tasks"
            subtitle={threadTitle}
            onOpenChange={onClose}
          />
        }
        content={
          <LayoutContent>
            <VStack gap={3}>
              <TextInput
                label="Find a task"
                isLabelHidden
                hasAutoFocus
                type="search"
                placeholder="Find a task"
                value={query}
                onChange={setQuery}
              />
              {error && (
                <Banner
                  status="error"
                  title="Couldn't change its tasks"
                  description={error}
                />
              )}
              {found.length > 0 ? (
                <TaskChecklist
                  label="Tasks"
                  tasks={found}
                  ticked={new Set(linked.map((task) => task.id))}
                  onTick={(id, isLinked) => {
                    setError(null);
                    onLink(id, isLinked).catch((err) => setError(String(err)));
                  }}
                />
              ) : (
                tasks && (
                  <EmptyState
                    isCompact
                    title={query ? "No task found" : "No open tasks"}
                  />
                )
              )}
            </VStack>
          </LayoutContent>
        }
      />
    </Dialog>
  );
}
