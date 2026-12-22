import { Avatar } from "@astryxdesign/core/Avatar";
import type { IconType } from "@astryxdesign/core/Icon";
import { Folder } from "lucide-react";
import type { ReactNode } from "react";

// A project's icon for its row: the image its folder uses as one, else the
// folder icon, which `SideNavItem` sizes and tints like any row icon.
export function projectIcon(
  src: string | null | undefined,
  name: string,
): ReactNode | IconType {
  return src ? (
    <Avatar
      src={src}
      name={name}
      alt=""
      size={16}
      shape="rounded"
      tooltip={false}
    />
  ) : (
    Folder
  );
}
