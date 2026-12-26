import { Button } from "@astryxdesign/core/Button";
import { useToast } from "@astryxdesign/core/Toast";
import { useCallback } from "react";

/** Says that a thread was marked as done, so it's in the Done group now. With
 * `onUndo`, a slip of the finger is easily put right. */
export function useThreadDoneToast() {
  const showToast = useToast();
  return useCallback(
    (title: string, onUndo?: () => void) => {
      const dismiss = showToast({
        body: `“${title}” is done.`,
        endContent: onUndo && (
          <Button
            variant="ghost"
            label="Undo"
            onClick={() => {
              dismiss();
              onUndo();
            }}
          />
        ),
      });
    },
    [showToast],
  );
}
