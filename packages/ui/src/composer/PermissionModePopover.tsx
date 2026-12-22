import { Button } from "@astryxdesign/core/Button";
import {
  DropdownMenu,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@astryxdesign/core/DropdownMenu";
import { ShieldCheck, ShieldOff } from "lucide-react";
import { composerControl } from "./composerControl";
import type { PermissionModeOption } from "./permissionModes";

interface PermissionModePopoverProps {
  // AI Leash's own permission levels, or an ACP agent's own modes (its "mode" config option).
  options: PermissionModeOption[];
  value: string;
  onSelect: (value: string) => void;
  // Shows the trigger in the warning style — AI Leash's own Full access. An
  // agent's modes carry no such flag in ACP, so theirs never warn.
  warn: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

// A second, simpler switcher next to `ModelPickerPopover` — a short fixed
// list, so a radio menu rather than a searchable palette.
export default function PermissionModePopover({
  options,
  value,
  onSelect,
  warn,
  open,
  onOpenChange,
}: PermissionModePopoverProps) {
  const active = options.find((o) => o.value === value) ?? options[0];

  return (
    <DropdownMenu
      isMenuOpen={open}
      onOpenChange={onOpenChange}
      placement="above"
      alignment="start"
      menuWidth="20rem"
      renderTrigger={(triggerProps) => (
        <Button
          {...triggerProps}
          {...composerControl}
          variant="ghost"
          size="sm"
          label={active?.label ?? value}
          icon={warn ? <ShieldOff size={14} /> : <ShieldCheck size={14} />}
          tooltip="Tool-call permission level"
        />
      )}
    >
      <DropdownMenuRadioGroup
        label="Tool-call permission level"
        value={value}
        onChange={onSelect}
      >
        {options.map((o) => (
          <DropdownMenuRadioItem
            key={o.value}
            value={o.value}
            label={o.label}
            description={o.subtitle ?? undefined}
          />
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenu>
  );
}
