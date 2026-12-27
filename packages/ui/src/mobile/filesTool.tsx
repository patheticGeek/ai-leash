import { Icon } from "@astryxdesign/core/Icon";
import { FolderTree } from "lucide-react";
import type { PanelRow } from "../panels/PanelRows";

/** The Files row of a Tools sheet. */
export interface FilesTool {
  // Why there's nothing to open here.
  cannotOpen?: string;
  onOpen: () => void;
}

export const filesToolRow = ({ cannotOpen }: FilesTool): PanelRow => ({
  id: "files",
  label: "Files",
  description: cannotOpen ?? "Look around in its checkout",
  startContent: <Icon icon={FolderTree} color="secondary" />,
  isDisabled: cannotOpen !== undefined,
});
