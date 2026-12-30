import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import { TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { reasonOf } from "../../primitives/useAsyncAction";

const styles = stylex.create({
  noShrink: { flexShrink: 0 },
  // A long branch or worktree name has no spaces: it breaks anywhere inside
  // the card rather than running past the popover.
  message: { minWidth: 0, overflowWrap: "anywhere" },
});

// Confirms deleting a `PickerList` row, in the row's place, with focus on
// Cancel; if git refuses the plain delete (a dirty worktree, an unmerged
// branch) the card turns into the force-delete confirm with git's reason.
// Kept inline rather than an `AlertDialog` so the popover never grows a
// second, heavier modal layer. When it goes, the list puts focus back on the
// row, or on its neighbour once the row is gone.
export default function DeleteConfirm({
  label,
  onDelete,
  onCancel,
}: {
  label: string;
  onDelete: (isForced: boolean) => Promise<void>;
  onCancel: () => void;
}) {
  const [phase, setPhase] = useState<
    "confirm" | "deleting" | "error" | "forcing"
  >("confirm");
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => cancelRef.current?.focus(), []);

  async function runDelete(isForced: boolean) {
    setPhase(isForced ? "forcing" : "deleting");
    try {
      await onDelete(isForced);
      // Success removes this row from the parent's list; nothing left to do.
    } catch (e) {
      setError(reasonOf(e));
      setPhase("error");
    }
  }

  const isForce = phase === "error" || phase === "forcing";
  const isBusy = phase === "deleting" || phase === "forcing";
  return (
    <Card variant="muted" padding={3}>
      <VStack gap={3}>
        <HStack gap={2} align="start">
          {isForce && (
            <HStack align="center" xstyle={styles.noShrink}>
              <Icon icon={TriangleAlert} size="sm" color="warning" />
            </HStack>
          )}
          <VStack gap={0.5} xstyle={styles.message}>
            <Text weight="semibold">Delete {label}?</Text>
            <Text type="supporting" color="secondary">
              {isForce
                ? `${error ?? "Git refused the delete."} Force deleting throws its changes away.`
                : "This can't be undone."}
            </Text>
          </VStack>
        </HStack>
        <HStack gap={1} justify="end">
          <Button
            ref={cancelRef}
            variant="ghost"
            size="sm"
            label="Cancel"
            isDisabled={isBusy}
            onClick={onCancel}
          />
          <Button
            variant="destructive"
            size="sm"
            label={isForce ? "Force delete" : "Delete"}
            isLoading={isBusy}
            onClick={() => void runDelete(isForce)}
          />
        </HStack>
      </VStack>
    </Card>
  );
}
