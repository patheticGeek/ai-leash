import type {
  BoardEpic,
  NewTask,
  TaskStatus,
  ThreadPick,
} from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { type ReactNode, useEffect, useState } from "react";
import { isEdited } from "../primitives/useDiscardGuard";
import { TaskLinkDraftFields } from "./TaskLinkFields";
import { hasLinkProblem, NO_LINKS, type TaskLinkDraft } from "./taskLinks";
import {
  CheckoutSection,
  ModalSection,
  TaskFieldRow,
  type TaskFields,
  TaskModalFrame,
} from "./taskModal";

interface Draft extends TaskFields, TaskLinkDraft {
  title: string;
  description: string;
  // Model, effort and permission overrides; unset parts use Settings.
  pick: ThreadPick;
}

const emptyDraft = (status: TaskStatus, epicId: string | null): Draft => ({
  title: "",
  description: "",
  status,
  priority: null,
  size: null,
  epicId,
  pick: {},
  ...NO_LINKS,
});

export interface NewTaskDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // Names the board in the header ("website").
  projectName: string;
  epics: BoardEpic[];
  // The column (and epic lane) it was opened from.
  status?: TaskStatus;
  epicId?: string | null;
  // The project isn't a git repository: its tasks share its one checkout.
  sharedCheckout: boolean;
  // Creates it, closes the dialog and, with `startNow`, starts it; a
  // rejection keeps the dialog open with the message, so only a failed
  // create may reject (a retry would create the task twice).
  onCreate: (task: NewTask, startNow: boolean) => Promise<void>;
  // The model, effort and permission rows (`TaskAgentFields`), whose
  // options are the app's.
  renderAgentFields: (
    pick: ThreadPick,
    onChange: (pick: ThreadPick) => void,
  ) => ReactNode;
}

// New task: the empty, editable version of Task details. Prefilled with
// the column (and epic lane) it was opened from. "Start it right away"
// (off by default) starts it on creation, with its agent settings over
// the task's settings.
export default function NewTaskDialog({
  open,
  onOpenChange,
  projectName,
  epics,
  status = "todo",
  epicId = null,
  sharedCheckout,
  onCreate,
  renderAgentFields,
}: NewTaskDialogProps) {
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(status, epicId));
  const [startNow, setStartNow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fresh fields every time it opens, not whatever was typed last time.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset only on open
  useEffect(() => {
    if (open) {
      setDraft(emptyDraft(status, epicId));
      setStartNow(false);
      setError(null);
    }
  }, [open]);

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const canCreate =
    draft.title.trim() !== "" && !hasLinkProblem(draft) && !saving;

  async function create() {
    if (!canCreate) return;
    setSaving(true);
    setError(null);
    const { priority, size, epicId, label, issueUrl, pullRequestUrl, ...rest } =
      draft;
    const fields: NewTask = {
      ...rest,
      priority: priority ?? undefined,
      size: size ?? undefined,
      epicId: epicId ?? undefined,
      label: label.trim() || undefined,
      issueUrl: issueUrl.trim() || undefined,
      pullRequestUrl: pullRequestUrl.trim() || undefined,
    };
    try {
      await onCreate(fields, startNow);
    } catch (err) {
      setError(String(err));
    }
    setSaving(false);
  }

  return (
    <TaskModalFrame
      isOpen={open}
      onOpenChange={onOpenChange}
      isDirty={isEdited(emptyDraft(status, epicId), draft) || startNow}
      title="New task"
      subtitle={`${projectName} board`}
      onSubmit={create}
      main={
        <>
          <TextInput
            label="Title"
            isLabelHidden
            size="lg"
            hasAutoFocus
            placeholder="Task title"
            value={draft.title}
            onChange={(title) => set({ title })}
          />
          <TaskFieldRow
            value={draft}
            onChange={set}
            epics={epics}
            canClearPriority
          />
          <ModalSection title="Description">
            <TextArea
              label="Description"
              isLabelHidden
              rows={12}
              placeholder="What should the agent do? Markdown works. This becomes the first message in the task's thread."
              value={draft.description}
              onChange={(description) => set({ description })}
            />
          </ModalSection>
          {error && (
            <Banner
              status="error"
              title="Couldn't create the task"
              description={error}
            />
          )}
        </>
      }
      rail={
        <>
          <ModalSection title="Task thread">
            {renderAgentFields(draft.pick, (pick) => set({ pick }))}
            <Text type="supporting" color="secondary">
              Unset values use Settings &gt; Threads &gt; Task thread defaults.
            </Text>
          </ModalSection>
          <CheckoutSection checkout={null} isShared={sharedCheckout} />
          <TaskLinkDraftFields value={draft} onChange={set} />
        </>
      }
      footer={
        <HStack gap={2} hAlign="between" vAlign="center">
          <CheckboxInput
            label="Start it right away"
            value={startNow}
            onChange={setStartNow}
          />
          <HStack gap={2}>
            <Button
              variant="secondary"
              label="Cancel"
              onClick={() => onOpenChange(false)}
            />
            <Button
              type="submit"
              variant="primary"
              label={saving ? "Creating…" : "Create task"}
              isDisabled={!canCreate}
            />
          </HStack>
        </HStack>
      }
    />
  );
}
