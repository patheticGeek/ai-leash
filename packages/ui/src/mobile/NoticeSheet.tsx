import { Button } from "@astryxdesign/core/Button";
import { Text } from "@astryxdesign/core/Text";
import { PhoneSheet, SheetForm } from "./PhoneSheet";

// All of what a row by the message box had one line for.
export function NoticeSheet({
  isOpen,
  onClose,
  title,
  text,
  action,
  onDismiss,
}: {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  text: string;
  // What can be done about it.
  action?: { label: string; onClick: () => void };
  onDismiss?: () => void;
}) {
  return (
    <PhoneSheet isOpen={isOpen} onClose={onClose} title={title}>
      <SheetForm>
        <Text>{text}</Text>
        {action && (
          <Button
            variant="primary"
            size="lg"
            width="100%"
            label={action.label}
            onClick={() => {
              action.onClick();
              onClose();
            }}
          />
        )}
        <Button
          variant="secondary"
          size="lg"
          width="100%"
          label={onDismiss ? "Dismiss" : "Done"}
          onClick={() => {
            onDismiss?.();
            onClose();
          }}
        />
      </SheetForm>
    </PhoneSheet>
  );
}
