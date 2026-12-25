import { FolderTree } from "lucide-react";
import type { PhoneRow } from "./PhoneRows";

/** The Files row of a Tools sheet. */
export interface FilesTool {
  // Why there's nothing to open here.
  cannotOpen?: string;
  onOpen: () => void;
}

export const filesToolRow = ({ cannotOpen }: FilesTool): PhoneRow => ({
  id: "files",
  label: "Files",
  description: cannotOpen,
  icon: FolderTree,
  hasChevron: cannotOpen === undefined,
  isDisabled: cannotOpen !== undefined,
});
