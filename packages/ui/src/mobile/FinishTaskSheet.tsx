import { Button } from "@astryxdesign/core/Button";
import { CLEAN_UP_TITLE, cleanUpLabel } from "../board/cleanupText";
import FinishTaskDialog, {
  CleanUpFirst,
  type FinishTaskDialogProps,
} from "../board/FinishTaskDialog";
import { PhoneSheet, SheetForm } from "./PhoneSheet";

// The desktop's `FinishTaskDialog`. With something to clean up it's a sheet,
// for its three ways on.
export function FinishTaskSheet(props: FinishTaskDialogProps) {
  const { pending, error, isWorking, onConfirm, onCleanUp, onClose } = props;
  const leftBehind = pending?.threadsToCleanUp?.length ?? 0;
  if (!pending || leftBehind === 0) return <FinishTaskDialog {...props} />;
  return (
    <PhoneSheet isOpen onClose={onClose} title={CLEAN_UP_TITLE}>
      <SheetForm>
        <CleanUpFirst pending={pending} error={error} />
        {onCleanUp && (
          <Button
            variant="primary"
            size="lg"
            width="100%"
            label={cleanUpLabel(leftBehind)}
            isDisabled={isWorking}
            onClick={onCleanUp}
          />
        )}
        <Button
          variant="secondary"
          size="lg"
          width="100%"
          label="Mark as done anyway"
          isDisabled={isWorking}
          onClick={onConfirm}
        />
      </SheetForm>
    </PhoneSheet>
  );
}
