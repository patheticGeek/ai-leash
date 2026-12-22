import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import {
  HStack,
  Layout,
  LayoutContent,
  LayoutFooter,
  VStack,
} from "@astryxdesign/core/Layout";
import { useEffect, useState } from "react";
import { isEdited, useDiscardGuard } from "../primitives/useDiscardGuard";

export interface BoardSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // Whether several tasks may be in progress at once.
  isParallel: boolean;
  // The project isn't a git repository: its tasks share its one checkout.
  sharedCheckout: boolean;
  // Saves and closes the dialog; a rejection keeps it open with the message.
  onSave: (isParallel: boolean) => Promise<void>;
}

// For non-git projects, where tasks share one checkout, whether several may
// be in progress at once.
export default function BoardSettingsDialog({
  open,
  onOpenChange,
  isParallel,
  sharedCheckout,
  onSave,
}: BoardSettingsDialogProps) {
  const [parallel, setParallel] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What it opened with, so a backdrop click only asks once it's changed.
  const [initial, setInitial] = useState<unknown>(null);

  // Fresh from the board every time it opens.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset only on open
  useEffect(() => {
    if (open) {
      setParallel(isParallel);
      setError(null);
      setInitial({ parallel: isParallel });
    }
  }, [open]);

  const guard = useDiscardGuard(
    open,
    initial !== null && isEdited(initial, { parallel }),
    () => onOpenChange(false),
  );

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await onSave(parallel);
    } catch (err) {
      setError(String(err));
    }
    setSaving(false);
  }

  return (
    <>
      {guard.confirm}
      <Dialog isOpen={open} onOpenChange={guard.onOpenChange} width={576}>
        <Layout
          header={
            <DialogHeader
              title="Board settings"
              subtitle="Settings for tasks on this board."
              onOpenChange={onOpenChange}
            />
          }
          content={
            <LayoutContent>
              <VStack gap={5}>
                {sharedCheckout && (
                  <CheckboxInput
                    label="Allow several tasks in progress at once"
                    description="This project isn't a git repository, so started tasks share its one checkout and can change the same files."
                    value={parallel}
                    onChange={setParallel}
                  />
                )}
                {error && (
                  <Banner
                    status="error"
                    title="Couldn't save the board settings"
                    description={error}
                  />
                )}
              </VStack>
            </LayoutContent>
          }
          footer={
            <LayoutFooter>
              <HStack gap={2} hAlign="end">
                <Button
                  variant="secondary"
                  label="Cancel"
                  onClick={() => onOpenChange(false)}
                />
                <Button
                  variant="primary"
                  label="Save"
                  isDisabled={saving}
                  onClick={save}
                />
              </HStack>
            </LayoutFooter>
          }
        />
      </Dialog>
    </>
  );
}
