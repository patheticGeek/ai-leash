import { Badge } from "@astryxdesign/core/Badge";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import { Check, Plus, ShieldAlert } from "lucide-react";
import { PanelRows } from "../panels/PanelRows";
import { connectionLabel, type MobileComputer } from "./computers";

const styles = stylex.create({
  // Keeps the names lined up.
  notCurrent: { visibility: "hidden" },
});

export interface ComputersSheetProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  computers: readonly MobileComputer[];
  currentId: string;
  onSelect: (id: string) => void;
  onAdd: () => void;
}

// The phone's computers, from the bottom of the Threads screen: which one it
// shows, and which ones have threads that wait.
export function ComputersSheet({
  isOpen,
  onOpenChange,
  computers,
  currentId,
  onSelect,
  onAdd,
}: ComputersSheetProps) {
  return (
    <BottomSheet
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      label="Computers"
      height="hug"
    >
      <VStack gap={3}>
        <Text type="label">Computers</Text>
        <PanelRows
          label="Computers"
          isInset={false}
          selectedId={currentId}
          onActivate={onSelect}
          rows={computers.map(({ id, connection, waiting }) => ({
            id,
            label:
              waiting > 0
                ? `${connection.hostName}, ${waiting} waiting for you`
                : connection.hostName,
            title: connection.hostName,
            description: connectionLabel(connection),
            startContent: (
              <Icon
                icon={Check}
                color="accent"
                xstyle={id !== currentId && styles.notCurrent}
              />
            ),
            endContent: waiting > 0 && (
              <Badge
                variant="warning"
                icon={<Icon icon={ShieldAlert} size="xsm" />}
                label={waiting}
              />
            ),
          }))}
        />
        <Button
          variant="secondary"
          size="lg"
          icon={<Icon icon={Plus} />}
          label="Add a computer"
          onClick={onAdd}
        />
      </VStack>
    </BottomSheet>
  );
}
