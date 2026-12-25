import { Badge } from "@astryxdesign/core/Badge";
import { Plus } from "lucide-react";
import { ConnectionState } from "./ConnectionState";
import type { MobileComputer } from "./computers";
import { PhoneDivider, PhoneRows, RadioRows } from "./PhoneRows";
import { PhoneSheet } from "./PhoneSheet";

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
    <PhoneSheet
      isOpen={isOpen}
      onClose={() => onOpenChange(false)}
      title="Computers"
    >
      <RadioRows
        label="Computers"
        value={currentId}
        onChange={onSelect}
        rows={computers.map(({ id, connection, waiting }) => ({
          value: id,
          name:
            waiting > 0
              ? `${connection.hostName}, ${waiting} waiting for you`
              : connection.hostName,
          title: connection.hostName,
          description: <ConnectionState connection={connection} />,
          endContent: waiting > 0 && (
            <Badge variant="warning" label={`${waiting} waiting`} />
          ),
        }))}
      />
      <PhoneDivider />
      <PhoneRows
        label="Add"
        rows={[{ id: "add", label: "Add a computer", icon: Plus }]}
        onActivate={onAdd}
      />
    </PhoneSheet>
  );
}
