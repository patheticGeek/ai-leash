// A task's own ID and its links, in the task window's rail: what New task
// drafts, and what Task details saves as each is left.

import { MAX_TASK_LABEL, type NamedTask, taskLabel } from "@ai-leash/core/text";
import type { BoardTask, TaskPatch } from "@ai-leash/core/types";
import { TextInput } from "@astryxdesign/core/TextInput";
import { useState } from "react";
import { type LinkField, linkProblemOf, type TaskLinkDraft } from "./taskLinks";
import { ModalSection } from "./taskModal";
import { useReportDirty } from "./useReportDirty";

const FIELDS: { key: LinkField; label: string; placeholder: string }[] = [
  { key: "label", label: "ID", placeholder: "Task number" },
  { key: "issueUrl", label: "Issue", placeholder: "Link, on any tracker" },
  {
    key: "pullRequestUrl",
    label: "Pull request",
    placeholder: "Link, on any host",
  },
];

function LinkInput({
  field: { key, label, placeholder },
  text,
  numbered,
  onChange,
  onLeave,
  onCancel,
}: {
  field: (typeof FIELDS)[number];
  text: string;
  // The task, once it has a number.
  numbered?: NamedTask;
  onChange: (text: string) => void;
  onLeave?: () => void;
  onCancel?: () => void;
}) {
  const problem = linkProblemOf(key, text);
  const isId = key === "label";
  return (
    <TextInput
      label={label}
      type={isId ? "text" : "url"}
      hasSpellCheck={false}
      autoComplete="off"
      placeholder={
        isId && numbered ? taskLabel({ number: numbered.number }) : placeholder
      }
      value={text}
      onChange={(next) =>
        onChange(isId ? [...next].slice(0, MAX_TASK_LABEL).join("") : next)
      }
      status={problem ? { type: "error", message: problem } : undefined}
      onBlur={onLeave}
      onKeyDown={(e) => {
        if (!onCancel) return;
        if (e.key === "Enter") {
          e.preventDefault();
          onLeave?.();
        } else if (e.key === "Escape") {
          // Cancel the edit, not the dialog.
          e.preventDefault();
          e.stopPropagation();
          onCancel();
        }
      }}
    />
  );
}

export function TaskLinkDraftFields({
  value,
  onChange,
}: {
  value: TaskLinkDraft;
  onChange: (patch: Partial<TaskLinkDraft>) => void;
}) {
  return (
    <ModalSection title="ID and links">
      {FIELDS.map((field) => (
        <LinkInput
          key={field.key}
          field={field}
          text={value[field.key]}
          onChange={(text) => onChange({ [field.key]: text })}
        />
      ))}
    </ModalSection>
  );
}

export function TaskLinkFields({
  task,
  onSave,
  onDirtyChange,
}: {
  task: BoardTask;
  onSave: (patch: TaskPatch) => void;
  onDirtyChange: (isDirty: boolean) => void;
}) {
  const [edited, setEdited] = useState<Partial<TaskLinkDraft>>({});
  useReportDirty(
    FIELDS.some(
      ({ key }) =>
        edited[key] !== undefined && edited[key] !== (task[key] ?? ""),
    ),
    onDirtyChange,
  );
  const drop = (key: LinkField) =>
    setEdited((edited) => ({ ...edited, [key]: undefined }));
  // Left as it is while it can't be saved.
  const leave = (key: LinkField) => {
    const text = edited[key]?.trim();
    if (text === undefined || linkProblemOf(key, text)) return;
    if (text !== (task[key] ?? "")) onSave({ [key]: text || null });
    drop(key);
  };
  return (
    <ModalSection title="ID and links">
      {FIELDS.map((field) => (
        <LinkInput
          key={field.key}
          field={field}
          numbered={task}
          text={edited[field.key] ?? task[field.key] ?? ""}
          onChange={(text) => setEdited((e) => ({ ...e, [field.key]: text }))}
          onLeave={() => leave(field.key)}
          onCancel={() => drop(field.key)}
        />
      ))}
    </ModalSection>
  );
}
