import { Button } from "@astryxdesign/core/Button";
import { rowPropsFor } from "../primitives/useRowList";
import type { NavRowPosition } from "./ThreadRow";
import { toneStyles } from "./tones";

// The row that folds and unfolds the rest of a list, as a row of that list.
export function MoreRow({
  id,
  label,
  onClick,
  ...position
}: {
  id: string;
  label: string;
  onClick: () => void;
} & NavRowPosition) {
  return (
    <Button
      variant="ghost"
      size="sm"
      {...rowPropsFor(
        id,
        { label, ...position },
        {
          role: position.level === undefined ? "listbox" : "tree",
          selection: "none",
          isSelected: false,
        },
      )}
      label={label}
      onClick={onClick}
      xstyle={toneStyles.showMore}
    />
  );
}
