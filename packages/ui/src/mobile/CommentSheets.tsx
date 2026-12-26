import type { ReviewComment } from "@ai-leash/core/types";
import { lineLabel, targetOfRows } from "@ai-leash/core/workspace";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack } from "@astryxdesign/core/Stack";
import { TextArea } from "@astryxdesign/core/TextArea";
import { ArrowDown, ArrowUp, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import type { DiffReview } from "../panels/DiffLines";
import type { PickedLines } from "../panels/touchReview";
import type { useCommenting } from "./commentSheets";
import { PhoneRows } from "./PhoneRows";
import { PhoneSheet, SheetForm } from "./PhoneSheet";
import { useCloseWhen } from "./useCloseWhen";

const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

// Writing a comment on lines of a file, and changing one that's there.
export function CommentSheets({
  sheet,
  onSheetChange,
  picked,
  setPicked,
  commentId,
  comments,
  onAdd,
  onEdit,
  onDelete,
}: ReturnType<typeof useCommenting>["sheets"] &
  Pick<DiffReview, "onAdd" | "onEdit" | "onDelete"> & {
    comments: readonly ReviewComment[];
  }) {
  // Kept until it's added or cancelled: Back on Android closes the sheet too.
  const [text, setText] = useState("");
  const close = () => onSheetChange(null, true);
  const target = picked && targetOfRows(picked.rows, picked.from, picked.to);
  const comment = comments.find((c) => c.id === commentId);
  const at = comment?.anchor;
  const isEditing = sheet === "comment-edit";
  const isOfOne = isEditing || sheet === "comment-menu";
  useCloseWhen(
    (sheet === "comment" && !target) || (isOfOne && !comment),
    close,
  );
  return (
    <>
      <PhoneSheet
        isOpen={sheet === "comment" && target !== null}
        onClose={close}
        title={
          target
            ? capital(
                `${target.isRemoved ? "removed " : ""}${lineLabel(target.startLine, target.endLine)}`,
              )
            : "Comment"
        }
        isForm
        // The lines it's about stay lit, and others can be tapped.
        hasScrim={false}
      >
        {picked && target && (
          <CommentForm
            text={text}
            onTextChange={setText}
            saveLabel="Add comment"
            onCancel={() => {
              setText("");
              close();
            }}
            onSave={async (body) => {
              await onAdd(picked.path, target, body);
              setText("");
              close();
            }}
            lines={{ picked, onChange: setPicked }}
          />
        )}
      </PhoneSheet>
      <PhoneSheet
        isOpen={isOfOne && comment !== undefined}
        onClose={close}
        title={
          isEditing
            ? "Edit comment"
            : at
              ? `Comment on ${lineLabel(at.startLine, at.endLine)}`
              : "Comment"
        }
        onBack={isEditing ? () => onSheetChange(null) : undefined}
        isForm={isEditing}
      >
        {comment && isEditing ? (
          <EditComment
            key={comment.id}
            body={comment.body}
            onCancel={() => onSheetChange(null)}
            onSave={async (body) => {
              await onEdit(comment.id, body);
              close();
            }}
          />
        ) : (
          <PhoneRows
            label="Comment actions"
            rows={[
              // One that the computer cut short can't be changed from here.
              ...(comment?.isCut
                ? []
                : [
                    {
                      id: "edit",
                      label: "Edit",
                      icon: Pencil,
                      hasChevron: true,
                    },
                  ]),
              {
                id: "delete",
                label: "Delete",
                icon: Trash2,
                isDestructive: true,
              },
            ]}
            onActivate={(id) => {
              if (id === "edit") return onSheetChange("comment-edit");
              if (comment) onDelete(comment.id);
              close();
            }}
          />
        )}
      </PhoneSheet>
    </>
  );
}

function EditComment({
  body,
  ...form
}: {
  body: string;
  onCancel: () => void;
  onSave: (body: string) => Promise<void>;
}) {
  const [text, setText] = useState(body);
  return (
    <CommentForm
      {...form}
      text={text}
      onTextChange={setText}
      saveLabel="Save"
    />
  );
}

function CommentForm({
  text,
  onTextChange,
  saveLabel,
  onCancel,
  onSave,
  lines,
}: {
  text: string;
  onTextChange: (text: string) => void;
  saveLabel: string;
  onCancel: () => void;
  // It stays open until that's done, and says why if it can't be.
  onSave: (body: string) => Promise<void>;
  // Left out when they can't be others any more.
  lines?: { picked: PickedLines; onChange: (lines: PickedLines) => void };
}) {
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const body = text.trim();
  const save = async () => {
    if (!body || isSaving) return;
    setIsSaving(true);
    setError(null);
    await onSave(body).catch((e) =>
      setError(e instanceof Error ? e.message : String(e)),
    );
    setIsSaving(false);
  };
  return (
    <SheetForm onSubmit={save}>
      {lines && <LineButtons {...lines} />}
      <TextArea
        label="Comment"
        isLabelHidden
        width="100%"
        placeholder="Leave a comment for the agent"
        rows={3}
        hasAutoFocus
        value={text}
        onChange={onTextChange}
        isDisabled={isSaving}
        status={error ? { type: "error", message: error } : undefined}
      />
      <HStack gap={2}>
        <Button
          variant="secondary"
          size="lg"
          width="100%"
          label="Cancel"
          onClick={onCancel}
        />
        <Button
          type="submit"
          variant="primary"
          size="lg"
          width="100%"
          label={saveLabel}
          isDisabled={!body}
          isLoading={isSaving}
        />
      </HStack>
    </SheetForm>
  );
}

// Takes the line before or after them in, too: dragging over them is a finger's
// work, not a screen reader's.
function LineButtons({
  picked,
  onChange,
}: {
  picked: PickedLines;
  onChange: (lines: PickedLines) => void;
}) {
  const { rows, from, to } = picked;
  const isLine = (at: number) =>
    rows[at] !== undefined &&
    rows[at].kind !== "note" &&
    rows[at].hunk === rows[from].hunk;
  return (
    <HStack gap={2}>
      <Button
        variant="secondary"
        size="lg"
        width="100%"
        label="Line above"
        icon={<Icon icon={ArrowUp} size="md" />}
        isDisabled={!isLine(from - 1)}
        onClick={() => onChange({ ...picked, from: from - 1 })}
      />
      <Button
        variant="secondary"
        size="lg"
        width="100%"
        label="Line below"
        icon={<Icon icon={ArrowDown} size="md" />}
        isDisabled={!isLine(to + 1)}
        onClick={() => onChange({ ...picked, to: to + 1 })}
      />
    </HStack>
  );
}
