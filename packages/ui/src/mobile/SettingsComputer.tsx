import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Badge } from "@astryxdesign/core/Badge";
import { ClickableCard } from "@astryxdesign/core/ClickableCard";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import { ChevronDown, Laptop, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { ConnectionDot } from "./ConnectionState";
import { connectionLabel, type MobileComputer } from "./computers";
import { PhoneDivider, PhoneRows, RadioRows } from "./PhoneRows";
import { PhoneSheet } from "./PhoneSheet";

const styles = stylex.create({
  // A long name is cut short, never what's next to it.
  text: { minWidth: 0 },
  fixed: { flexShrink: 0 },
});

const ACCESS = {
  read: { label: "Read", variant: "neutral" },
  read_write: { label: "Read & write", variant: "blue" },
} as const;

const AccessBadge = ({ access }: Pick<MobileComputer, "access">) =>
  access && (
    <Badge variant={ACCESS[access].variant} label={ACCESS[access].label} />
  );

/** "Connected · encrypted · Home shows it". */
function stateOf({ id, connection }: MobileComputer, homeId: string): string {
  const isEncrypted =
    connection.phase === "connected" && connection.isEncrypted;
  return [
    connectionLabel(connection),
    isEncrypted && "encrypted",
    id === homeId && "Home shows it",
  ]
    .filter(Boolean)
    .join(" · ");
}

// Whose settings the screen shows. It's the button to show another's.
export function SettingsComputerCard({
  computer,
  homeId,
  onOpen,
}: {
  computer: MobileComputer;
  homeId: string;
  onOpen: () => void;
}) {
  const { connection, access } = computer;
  const { hostName } = connection;
  const state = stateOf(computer, homeId);
  const said = [hostName, access && ACCESS[access].label, state]
    .filter(Boolean)
    .join(", ");
  return (
    <VStack paddingInline={4} paddingBlock={1}>
      <ClickableCard
        label={`Computer: ${said}`}
        padding={3}
        width="100%"
        onClick={onOpen}
      >
        <HStack gap={3} align="center">
          <Icon icon={Laptop} size="lg" color="secondary" />
          <StackItem size="fill" xstyle={styles.text}>
            <VStack>
              <HStack gap={2} align="center">
                <ConnectionDot connection={connection} />
                <Text weight="medium" maxLines={1} xstyle={styles.text}>
                  {hostName}
                </Text>
                <StackItem xstyle={styles.fixed}>
                  <AccessBadge access={access} />
                </StackItem>
              </HStack>
              <Text type="supporting" color="secondary" maxLines={1}>
                {state}
              </Text>
            </VStack>
          </StackItem>
          <Icon icon={ChevronDown} size="md" color="secondary" />
        </HStack>
      </ClickableCard>
    </VStack>
  );
}

// The phone's computers, to show the settings of one, forget one or add another.
// Home goes on showing the one it shows.
export function SettingsComputerSheet({
  isOpen,
  onClose,
  computers,
  shownId,
  homeId,
  onShow,
  onRemove,
  onAdd,
}: {
  isOpen: boolean;
  onClose: () => void;
  computers: readonly MobileComputer[];
  shownId: string;
  homeId: string;
  onShow: (id: string) => void;
  onRemove: (id: string) => void;
  onAdd: () => void;
}) {
  const [removing, setRemoving] = useState<MobileComputer | null>(null);
  // Android's Back closes the sheet, and the question with it.
  if (!isOpen && removing) setRemoving(null);
  return (
    <>
      <PhoneSheet isOpen={isOpen} onClose={onClose} title="Computer">
        <RadioRows
          label="Computer"
          value={shownId}
          onChange={onShow}
          rows={computers.map((computer) => {
            const { id, connection, access } = computer;
            const { hostName } = connection;
            return {
              value: id,
              name: hostName,
              title: (
                <HStack gap={2} align="center">
                  <Text maxLines={1} xstyle={styles.text}>
                    {hostName}
                  </Text>
                  <StackItem xstyle={styles.fixed}>
                    <AccessBadge access={access} />
                  </StackItem>
                </HStack>
              ),
              description: (
                <HStack gap={2} align="center">
                  <ConnectionDot connection={connection} />
                  <Text type="supporting" color="secondary" maxLines={1}>
                    {stateOf(computer, homeId)}
                  </Text>
                </HStack>
              ),
              buttons: [
                {
                  label: `Remove ${hostName}`,
                  icon: Trash2,
                  onClick: () => setRemoving(computer),
                },
              ],
            };
          })}
        />
        <PhoneDivider />
        <PhoneRows
          label="Add"
          rows={[
            {
              id: "add",
              label: "Add a computer",
              description: "Find one on this network, or type its address.",
              icon: Plus,
            },
          ]}
          onActivate={onAdd}
        />
      </PhoneSheet>
      <AlertDialog
        isOpen={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title={`Remove “${removing?.connection.hostName ?? ""}”?`}
        description="This phone no longer hears from it. You can add it again later."
        actionLabel="Remove"
        onAction={() => {
          if (removing) onRemove(removing.id);
          setRemoving(null);
        }}
      />
    </>
  );
}
