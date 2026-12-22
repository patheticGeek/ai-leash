import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { CodeXml } from "lucide-react";

// The top bar's shortcut that opens the thread's checkout in the external
// editor from Settings (`command`); a failed launch says why in its tooltip.
export function OpenInEditorButton({
  command,
  error,
  onOpen,
}: {
  command: string;
  error?: string | null;
  onOpen: () => void;
}) {
  return (
    <IconButton
      variant="ghost"
      size="sm"
      label="Open in external editor"
      icon={<Icon icon={CodeXml} size="sm" />}
      onClick={onOpen}
      tooltip={error ?? `Open in external editor (${command})`}
    />
  );
}
