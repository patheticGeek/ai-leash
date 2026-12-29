import { TASK_SORTS, type TaskSort } from "@ai-leash/core/board";
import {
  DropdownMenu,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@astryxdesign/core/DropdownMenu";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { ArrowDownUp } from "lucide-react";

// What order every column's cards are in. Its button is filled while that
// isn't the board's own, as cards can't be put in a place of their own then.
export function SortMenu({
  value,
  onChange,
}: {
  value: TaskSort;
  onChange: (sort: TaskSort) => void;
}) {
  const current = TASK_SORTS.find((sort) => sort.value === value);
  const label = value === "manual" ? "Sort" : `Sort: ${current?.label}`;
  return (
    <DropdownMenu
      alignment="end"
      menuWidth="12rem"
      renderTrigger={(triggerProps) => (
        <IconButton
          {...triggerProps}
          variant={value === "manual" ? "ghost" : "secondary"}
          size="sm"
          label={label}
          tooltip={label}
          icon={<Icon icon={ArrowDownUp} size="sm" />}
        />
      )}
    >
      <DropdownMenuRadioGroup
        label="Sort"
        value={value}
        onChange={(next) => onChange(next as TaskSort)}
      >
        {TASK_SORTS.map((sort) => (
          <DropdownMenuRadioItem key={sort.value} {...sort} />
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenu>
  );
}
