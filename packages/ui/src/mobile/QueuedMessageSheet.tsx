import type { QueuedMessage } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { ArrowDown, ArrowUp, SendHorizontal, Trash2 } from "lucide-react";
import { useState } from "react";
import { AttachmentChips } from "../thread";

export interface QueuedMessageSheetProps {
  // Closed when it isn't one of `queue`.
  messageId: number | null;
  queue: readonly QueuedMessage[];
  onOpenChange: (isOpen: boolean) => void;
  onEdit: (id: number, text: string) => void;
  onMove: (id: number, index: number) => void;
  onSendNow: (id: number) => void;
  onRemove: (id: number) => void;
}

// One of the messages that wait for the turn to end: its text to change, and
// when it goes. The others are the box's drawer.
export function QueuedMessageSheet({
  messageId,
  queue,
  onOpenChange,
  ...actions
}: QueuedMessageSheetProps) {
  const index = queue.findIndex((m) => m.id === messageId);
  return (
    <BottomSheet
      isOpen={index >= 0}
      onOpenChange={onOpenChange}
      label="Queued message"
      purpose="form"
      height="hug"
    >
      {index >= 0 && (
        <Message
          key={messageId}
          message={queue[index]}
          index={index}
          count={queue.length}
          {...actions}
        />
      )}
    </BottomSheet>
  );
}

function Message({
  message: { id, text, attachments = [], error, isCut },
  index,
  count,
  onEdit,
  onMove,
  onSendNow,
  onRemove,
}: Omit<QueuedMessageSheetProps, "messageId" | "queue" | "onOpenChange"> & {
  message: QueuedMessage;
  index: number;
  count: number;
}) {
  const [draft, setDraft] = useState(text);
  const isEdited = draft !== text;
  const isEmpty = draft.trim() === "" && attachments.length === 0;
  return (
    <VStack gap={4}>
      <HStack justify="between" align="center">
        <Text type="label">Queued message</Text>
        <Text type="supporting" color="secondary">
          {index === 0 ? "Goes next" : `${index + 1} of ${count}`}
        </Text>
      </HStack>
      {error && (
        <Banner
          status="error"
          collapsible={false}
          title="Not sent"
          description={error}
        />
      )}
      <TextArea
        label="Message"
        isLabelHidden
        width="100%"
        rows={5}
        value={draft}
        onChange={(next) => setDraft(next)}
        isReadOnly={isCut}
        description={
          isCut
            ? "It's too long to show in full. Edit it on the computer."
            : undefined
        }
      />
      {attachments.length > 0 && <AttachmentChips attachments={attachments} />}
      {isEdited ? (
        <Button
          variant="primary"
          size="lg"
          label="Save"
          isDisabled={isEmpty}
          onClick={() => onEdit(id, draft)}
        />
      ) : (
        <Button
          variant="primary"
          size="lg"
          icon={<Icon icon={SendHorizontal} />}
          label="Send now"
          onClick={() => onSendNow(id)}
        />
      )}
      {count > 1 && (
        <HStack gap={2}>
          <StackItem size="fill">
            <Button
              variant="secondary"
              size="lg"
              width="100%"
              icon={<Icon icon={ArrowUp} />}
              label="Earlier"
              isDisabled={index === 0}
              onClick={() => onMove(id, index - 1)}
            />
          </StackItem>
          <StackItem size="fill">
            <Button
              variant="secondary"
              size="lg"
              width="100%"
              icon={<Icon icon={ArrowDown} />}
              label="Later"
              isDisabled={index === count - 1}
              onClick={() => onMove(id, index + 1)}
            />
          </StackItem>
        </HStack>
      )}
      <Button
        variant="ghost"
        size="lg"
        icon={<Icon icon={Trash2} />}
        label="Remove"
        onClick={() => onRemove(id)}
      />
    </VStack>
  );
}
