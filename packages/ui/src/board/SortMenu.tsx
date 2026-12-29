import { TASK_SORTS, type TaskSort } from "@ai-leash/core/board";
import { Button } from "@astryxdesign/core/Button";
import {
  DropdownMenu,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@astryxdesign/core/DropdownMenu";
import { Icon } from "@astryxdesign/core/Icon";
import { ArrowDownUp } from "lucide-react";

// What order every column's cards are in, which its button is called.
export function SortMenu({
  value,
  onChange,
  isIconOnly,
}: {
  value: TaskSort;
  onChange: (sort: TaskSort) => void;
  isIconOnly: boolean;
}) {
  const current = TASK_SORTS.find((sort) => sort.value === value);
  const label = `Sort: ${current?.label}`;
  return (
    <DropdownMenu
      alignment="end"
      menuWidth="12rem"
      renderTrigger={(triggerProps) => (
        <Button
          {...triggerProps}
          variant="ghost"
          size="sm"
          label={label}
          tooltip={label}
          isIconOnly={isIconOnly}
          icon={<Icon icon={ArrowDownUp} size="sm" />}
        >
          {current?.label}
        </Button>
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
