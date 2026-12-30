import { HStack } from "@astryxdesign/core/Stack";
import { TextInput } from "@astryxdesign/core/TextInput";
import * as stylex from "@stylexjs/stylex";
import { type ReactNode, useState } from "react";
import { composerControl } from "./composerControl";
import EffortPickerPopover from "./EffortPickerPopover";
import ModelPickerPopover, { type PickerOption } from "./ModelPickerPopover";
import PermissionModePopover from "./PermissionModePopover";
import type { PermissionModeOption } from "./permissionModes";

const styles = stylex.create({
  // The composer's own footer row, which it stands in for.
  bar: { minWidth: 0 },
});

export interface ComposerToolbarProps {
  // Which model/agent answers.
  model: {
    options: PickerOption[];
    activeKey: string | null;
    label: string;
    onSelect: (key: string) => void;
    // Set when nothing can be sent with what's picked — the agent is turned
    // off or deleted in Settings, or the model is no longer offered. The
    // trigger turns red and shows this as its tooltip.
    blockedReason?: string | null;
    // A picked model waits for the agent's connection to come up.
    isPending?: boolean;
    // Set to open it from outside ("/model"); else it's opened by its button.
    isOpen?: boolean;
    onOpenChange?: (isOpen: boolean) => void;
    // Types into its search for the user (the web demo's script).
    query?: string;
  };
  // The agent's own "thought level" picker; hidden when it has none.
  effort?: {
    options: { value: string; name: string }[];
    value: string;
    onSelect: (value: string) => void;
  } | null;
  // The agent's own modes, else AI Leash's permission levels
  // (`PERMISSION_LEVEL_OPTIONS`); left out until they're known.
  permission?: {
    options: PermissionModeOption[];
    value: string;
    onSelect: (value: string) => void;
    // Full access: the trigger's warning style.
    isWarning?: boolean;
  } | null;
  // Free-text model id, for a provider with no model list to pick from.
  modelId?: { value: string; onChange: (value: string) => void } | null;
}

// The pickers in the composer's footer, after what `children` puts first
// (attach): which model/agent answers, its effort level, and the permission
// level — ghost buttons opening menus above them. One tab stop between them
// (`useComposerToolbar`, on the composer).
export default function ComposerToolbar({
  model,
  effort,
  permission,
  modelId,
  children,
}: Partial<ComposerToolbarProps> & { children?: ReactNode }) {
  const [isModelOpen, setIsModelOpen] = useState(false);
  const [isPermissionOpen, setIsPermissionOpen] = useState(false);
  return (
    <HStack
      role="toolbar"
      aria-label="Message options"
      gap={1}
      wrap="wrap"
      vAlign="center"
      xstyle={styles.bar}
    >
      {children}
      {model && (
        <ModelPickerPopover
          options={model.options}
          activeKey={model.activeKey}
          onSelect={model.onSelect}
          triggerLabel={model.label}
          dangerMessage={model.blockedReason}
          loading={model.isPending}
          open={model.isOpen ?? isModelOpen}
          query={model.query}
          onOpenChange={(isOpen) => {
            setIsModelOpen(isOpen);
            model.onOpenChange?.(isOpen);
          }}
        />
      )}
      {effort && (
        <EffortPickerPopover
          options={effort.options}
          value={effort.value}
          onSelect={effort.onSelect}
        />
      )}
      {permission && (
        <PermissionModePopover
          options={permission.options}
          value={permission.value}
          onSelect={permission.onSelect}
          warn={permission.isWarning ?? false}
          open={isPermissionOpen}
          onOpenChange={setIsPermissionOpen}
        />
      )}
      {modelId && (
        <TextInput
          {...composerControl}
          label="Model id"
          isLabelHidden
          size="sm"
          width={160}
          value={modelId.value}
          onChange={modelId.onChange}
          placeholder="model id"
        />
      )}
    </HStack>
  );
}
