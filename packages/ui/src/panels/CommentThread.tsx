import { lineLabel } from "@ai-leash/core/workspace";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import * as stylex from "@stylexjs/stylex";
import { Pencil, Trash2 } from "lucide-react";
import { type KeyboardEvent, useContext, useState } from "react";
import Markdown from "../primitives/Markdown";
import { useAsyncAction } from "../primitives/useAsyncAction";
import { TouchPromptsContext } from "../thread/promptContext";

const styles = stylex.create({
  actions: { flexShrink: 0 },
});

// The box for writing a comment: a new one under the picked lines, or an
// existing one being edited. Ctrl/Cmd+Enter saves, Escape cancels. What
// couldn't be saved stays in it, with why.
function CommentForm({
  initial,
  saveLabel,
  saveKeys,
  onSave,
  onCancel,
}: {
  initial: string;
  saveLabel: string;
  saveKeys?: string;
  onSave: (body: string) => Promise<void> | void;
  onCancel: () => void;
}) {
  const size = useContext(TouchPromptsContext) ? "lg" : "sm";
  // What it starts with, until it's typed in.
  const [edited, setBody] = useState<string | null>(null);
  const body = edited ?? initial;
  const { pending, error, run } = useAsyncAction();
  const canSave = body.trim().length > 0 && !pending;
  const save = () => void run(async () => onSave(body.trim()));

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && canSave) {
      e.preventDefault();
      save();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
    }
  }

  return (
    <VStack gap={2} onKeyDown={onKeyDown}>
      <TextArea
        label="Comment"
        isLabelHidden
        value={body}
        onChange={setBody}
        placeholder="Leave a comment for the agent"
        rows={3}
        size={size}
        hasAutoFocus
        isDisabled={pending}
        status={error ? { type: "error", message: error } : undefined}
      />
      <HStack gap={2} hAlign="end">
        <Button variant="ghost" size={size} label="Cancel" onClick={onCancel} />
        <Button
          variant="primary"
          size={size}
          label={saveLabel}
          isDisabled={!canSave}
          isLoading={pending}
          onClick={save}
          tooltip={saveKeys}
        />
      </HStack>
    </VStack>
  );
}

// One inline comment thread under a file's lines, in the editor (the app
// portals it into a block widget of its editor) or the Diff tab: a draft review comment
// with Edit / Delete, or, with no `body`, the box for a new one.
export function CommentThread({
  saveKeys,
  startLine,
  endLine,
  body,
  draft = "",
  isOutdated = false,
  isRemoved = false,
  isCut = false,
  isReadOnly = false,
  onSave,
  onCancel,
  onDelete,
}: {
  // Ctrl/⌘+Enter, as this platform writes it.
  saveKeys?: string;
  startLine: number;
  endLine: number;
  // Undefined: a new comment being written.
  body?: string;
  // What a new comment's box holds until someone types in it.
  draft?: string;
  isOutdated?: boolean;
  // On lines the change removed (the Diff tab), numbered as they were.
  isRemoved?: boolean;
  // Its body is only the beginning: it can't be edited from here.
  isCut?: boolean;
  isReadOnly?: boolean;
  // Rejects with why it couldn't be saved.
  onSave: (body: string) => Promise<void> | void;
  // A new comment's Cancel.
  onCancel?: () => void;
  onDelete?: () => void;
}) {
  const size = useContext(TouchPromptsContext) ? "lg" : "sm";
  const [isEditing, setIsEditing] = useState(body === undefined);
  const where = `${isRemoved ? "removed " : ""}${lineLabel(startLine, endLine)}`;
  const heading = isOutdated
    ? `Comment on ${where} · outdated, the code changed`
    : `Comment on ${where}`;

  return (
    <Card padding={2} variant="muted">
      <VStack gap={1.5}>
        <HStack gap={2} hAlign="between" vAlign="center">
          {/* The heading wraps in a narrow panel; the buttons keep their
              width. */}
          <StackItem size="fill">
            <Text type="supporting" color="secondary">
              {heading}
            </Text>
          </StackItem>
          {body !== undefined && !isEditing && !isReadOnly && (
            <HStack gap={0.5} xstyle={styles.actions}>
              {!isCut && (
                <IconButton
                  variant="ghost"
                  size={size}
                  label="Edit comment"
                  tooltip="Edit"
                  icon={<Pencil size={14} />}
                  onClick={() => setIsEditing(true)}
                />
              )}
              <IconButton
                variant="ghost"
                size={size}
                label="Delete comment"
                tooltip="Delete"
                icon={<Trash2 size={14} />}
                onClick={onDelete}
              />
            </HStack>
          )}
        </HStack>
        {isEditing ? (
          <CommentForm
            initial={body ?? draft}
            saveKeys={saveKeys}
            saveLabel={body === undefined ? "Comment" : "Save"}
            onSave={async (next) => {
              await onSave(next);
              setIsEditing(false);
            }}
            onCancel={() =>
              body === undefined ? onCancel?.() : setIsEditing(false)
            }
          />
        ) : (
          <Markdown content={body ?? ""} />
        )}
      </VStack>
    </Card>
  );
}
