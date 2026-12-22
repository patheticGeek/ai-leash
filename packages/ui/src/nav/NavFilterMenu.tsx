import type { Preferences } from "@ai-leash/core/types";
import {
  DropdownMenu,
  DropdownMenuGroup,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@astryxdesign/core/DropdownMenu";
import { Icon } from "@astryxdesign/core/Icon";
import { colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { ListFilter } from "lucide-react";

const styles = stylex.create({
  // The filter button stays lit while a task-thread filter is on.
  filterOn: { color: colorVars["--color-text-accent"] },
});

export type NavLayout = Preferences["sidebarLayout"];
export type NavTaskThreads = Preferences["sidebarTaskThreads"];

// Beside the Projects title: how threads are listed, and where the board
// tasks' threads go.
export function NavFilterMenu({
  layout,
  onLayoutChange,
  taskThreads,
  onTaskThreadsChange,
}: {
  layout: NavLayout;
  onLayoutChange: (layout: NavLayout) => void;
  taskThreads: NavTaskThreads;
  onTaskThreadsChange: (taskThreads: NavTaskThreads) => void;
}) {
  return (
    <DropdownMenu
      placement="below"
      alignment="end"
      button={{
        label: "Filter the nav panel",
        variant: "ghost",
        size: "sm",
        icon: <Icon icon={ListFilter} size="sm" />,
        isIconOnly: true,
        xstyle: taskThreads !== "all" ? styles.filterOn : undefined,
      }}
      hasChevron={false}
    >
      <DropdownMenuGroup title="Threads">
        <DropdownMenuRadioGroup
          label="Threads"
          value={layout}
          onChange={(value) => onLayoutChange(value as NavLayout)}
        >
          <DropdownMenuRadioItem value="project" label="Grouped by project" />
          <DropdownMenuRadioItem value="flat" label="Flat list" />
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
      <DropdownMenuGroup title="Task threads">
        <DropdownMenuRadioGroup
          label="Task threads"
          value={taskThreads}
          onChange={(value) => onTaskThreadsChange(value as NavTaskThreads)}
        >
          <DropdownMenuRadioItem value="all" label="Mixed in" />
          <DropdownMenuRadioItem value="top" label="Grouped at the top" />
          <DropdownMenuRadioItem value="hide" label="Hidden" />
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
    </DropdownMenu>
  );
}
