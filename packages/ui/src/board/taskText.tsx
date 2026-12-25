// A task's own words, and its thread's timer: what the details dialog and the
// phone's task screen share.

import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import * as stylex from "@stylexjs/stylex";
import { Pencil } from "lucide-react";
import { useEffect, useState } from "react";
import Markdown from "../primitives/Markdown";
import MetaText from "../primitives/MetaText";
import { ModalSection } from "./taskModal";
import { useElapsed } from "./useElapsed";

const noop = () => {};

export function WorkingFor({ startedAtMs }: { startedAtMs: number }) {
  // The duration never splits ("1h" over "24m"); the words before it may wrap.
  return (
    <Text>
      Working for <MetaText type="inherit">{useElapsed(startedAtMs)}</MetaText>
    </Text>
  );
}

// The app's chrome is unselectable (`index.css`); the title and
// description are text you copy from.
const styles = stylex.create({
  selectable: {
    userSelect: "text",
  },
});

// Tells the dialog whether a field holds an edit not yet saved, so a
// backdrop click asks before dropping it; clears it when the field goes.
function useReportDirty(dirty: boolean, report: (dirty: boolean) => void) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: report is stable
  useEffect(() => {
    report(dirty);
  }, [dirty]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: on unmount only
  useEffect(() => () => report(false), []);
}

// The title: a Heading with an edit button, or a TextInput while editing
// (Enter or blur saves, Escape cancels).
export function TitleField({
  title,
  onSave,
  onDirtyChange = noop,
  buttonSize = "sm",
  level = 2,
}: {
  title: string;
  // Left out, it can only be read.
  onSave?: (title: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  buttonSize?: "sm" | "lg";
  // 1 where it's the screen's own.
  level?: 1 | 2;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  useReportDirty(editing !== null && editing !== title, onDirtyChange);
  if (editing === null) {
    return (
      <HStack gap={2} vAlign="start" hAlign="between">
        <Heading
          level={level}
          weight={level === 2 ? "normal" : undefined}
          maxLines={level === 2 ? 2 : undefined}
          xstyle={styles.selectable}
        >
          {title}
        </Heading>
        {onSave && (
          <IconButton
            variant="ghost"
            size={buttonSize}
            label="Edit title"
            tooltip="Edit title"
            icon={<Icon icon={Pencil} size="sm" />}
            onClick={() => setEditing(title)}
          />
        )}
      </HStack>
    );
  }
  const commit = () => {
    if (editing.trim() && editing !== title) onSave?.(editing.trim());
    setEditing(null);
  };
  return (
    <TextInput
      label="Title"
      isLabelHidden
      size="lg"
      hasAutoFocus
      value={editing}
      onChange={setEditing}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        } else if (e.key === "Escape") {
          // Cancel the edit, not the dialog.
          e.preventDefault();
          e.stopPropagation();
          setEditing(null);
        }
      }}
    />
  );
}

// The description: rendered Markdown with an edit button, or a TextArea
// with Cancel / Save while editing.
export function DescriptionField({
  description,
  onSave,
  onDirtyChange = noop,
  buttonSize = "sm",
  Section = ModalSection,
}: {
  description: string;
  // Left out, it can only be read.
  onSave?: (description: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  buttonSize?: "sm" | "lg";
  Section?: typeof ModalSection;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  useReportDirty(editing !== null && editing !== description, onDirtyChange);
  return (
    <Section
      title="Description"
      action={
        editing === null &&
        onSave && (
          <IconButton
            variant="ghost"
            size={buttonSize}
            label="Edit description"
            tooltip="Edit description"
            icon={<Icon icon={Pencil} size="sm" />}
            onClick={() => setEditing(description)}
          />
        )
      }
    >
      {editing === null ? (
        description.trim() ? (
          <VStack xstyle={styles.selectable}>
            <Markdown content={description} />
          </VStack>
        ) : (
          <Text color="secondary">No description</Text>
        )
      ) : (
        <VStack gap={2}>
          <TextArea
            label="Description"
            isLabelHidden
            rows={12}
            hasAutoFocus
            placeholder="What should the agent do? Markdown works."
            value={editing}
            onChange={setEditing}
          />
          <HStack gap={2} hAlign="end">
            <Button
              variant="secondary"
              size={buttonSize}
              label="Cancel"
              onClick={() => setEditing(null)}
            />
            <Button
              variant="primary"
              size={buttonSize}
              label="Save"
              onClick={() => {
                if (editing !== description) onSave?.(editing);
                setEditing(null);
              }}
            />
          </HStack>
        </VStack>
      )}
    </Section>
  );
}
