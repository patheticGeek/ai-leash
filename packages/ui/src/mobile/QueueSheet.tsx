import type { QueuedMessage } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, StackItem } from "@astryxdesign/core/Stack";
import { TextArea } from "@astryxdesign/core/TextArea";
import {
  ArrowDown,
  ArrowUp,
  CircleAlert,
  SendHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";
import { AttachmentChips } from "../thread";
import { PhoneNote, PhoneRows } from "./PhoneRows";
import { type OnSheetChange, PhoneSheet, SheetForm } from "./PhoneSheet";
import { queuedText } from "./queuedText";
import { type QueuedSheet, queuedIdIn } from "./threadSheets";

export interface QueueSheetProps {
  // Closed when it's none of these', or the message is gone.
  sheet: string | null;
  onSheetChange: OnSheetChange<QueuedSheet>;
  queue: readonly QueuedMessage[];
  onEdit: (id: number, text: string) => void;
  onMove: (id: number, index: number) => void;
  onSendNow: (id: number) => void;
  onRemove: (id: number) => void;
}

// The messages that wait for the turn to end, in the order they go, and on a
// page of its own each one's text to change and when it goes.
export function QueueSheet({
  sheet,
  onSheetChange,
  queue,
  onSendNow,
  onRemove,
  ...change
}: QueueSheetProps) {
  const openId = queuedIdIn(sheet);
  const index = queue.findIndex((m) => m.id === openId);
  const isMessage = index >= 0;
  const back = () => onSheetChange(null);
  return (
    <PhoneSheet
      isOpen={(sheet === "queue" && queue.length > 0) || isMessage}
      onClose={() => onSheetChange(null, true)}
      title={isMessage ? "Queued message" : "Queued messages"}
      onBack={isMessage ? back : undefined}
      isForm={isMessage}
    >
      {isMessage ? (
        <Message
          key={openId}
          message={queue[index]}
          index={index}
          count={queue.length}
          onSendNow={(id) => {
            onSendNow(id);
            back();
          }}
          onRemove={(id) => {
            onRemove(id);
            back();
          }}
          {...change}
          onEdit={(id, text) => {
            change.onEdit(id, text);
            back();
          }}
        />
      ) : (
        <>
          <PhoneNote>
            One goes each time a turn ends. Tap one to edit it or move it.
          </PhoneNote>
          <PhoneRows
            label="Queued messages"
            onActivate={(id) => onSheetChange(`queued-${Number(id)}`)}
            rows={queue.map((message, i) => ({
              id: String(message.id),
              label: queuedText(message),
              description: message.error
                ? "Not sent"
                : i === 0
                  ? "Next"
                  : i === 1
                    ? "After that"
                    : `Number ${i + 1}`,
              ...(message.error
                ? { icon: CircleAlert, iconColor: "error" as const }
                : {}),
              buttons: [
                {
                  label: "Send now",
                  icon: SendHorizontal,
                  onClick: () => onSendNow(message.id),
                },
                {
                  label: "Remove",
                  icon: X,
                  onClick: () => onRemove(message.id),
                },
              ],
            }))}
          />
        </>
      )}
    </PhoneSheet>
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
}: Omit<QueueSheetProps, "sheet" | "queue" | "onSheetChange"> & {
  message: QueuedMessage;
  index: number;
  count: number;
}) {
  const [draft, setDraft] = useState(text);
  const isEdited = draft !== text;
  const isEmpty = draft.trim() === "" && attachments.length === 0;
  return (
    <SheetForm>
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
    </SheetForm>
  );
}
