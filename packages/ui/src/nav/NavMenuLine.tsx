import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { Kbd } from "@astryxdesign/core/Kbd";
import { HStack, StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import {
  borderVars,
  colorVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { FolderPlus, Search, SquarePen } from "lucide-react";

const styles = stylex.create({
  // The Search button's icon and text at its start and its Ctrl+K badge at
  // its end, like the rows' badges below it. Button wraps its content in a
  // span that hugs the text, so the row can't grow to the edge from inside
  // it; instead the button is a size container and the row takes its full
  // content width (`100cqw`). The rows' inline padding (navItemStyles'
  // `--spacing-2`, not Button's `--spacing-3`), so its icon, text and badge
  // line up with theirs.
  searchButton: {
    containerType: "inline-size",
    paddingInline: spacingVars["--spacing-2"],
  },
  searchContent: { width: "100cqw" },
  // Ghost with a hairline outline: findable as buttons without a frosted
  // fill pulling the eye. Astryx has no outline variant; an inset shadow
  // draws the border without changing their size.
  outlined: {
    boxShadow: `inset 0 0 0 ${borderVars["--border-width"]} ${colorVars["--color-border"]}`,
  },
});

// The nav panel's top line: one compact toolbar line of ghost buttons with a
// hairline outline, so the chrome stays quiet next to the threads. Search
// fills the line (its Ctrl+K badge says it's the place to type), then New
// thread and Add project as square icon buttons with tooltips.
export function NavMenuLine({
  searchKeys,
  newThreadShortcut,
  onSearch,
  onNewThread,
  onAddProject,
}: {
  searchKeys?: string;
  newThreadShortcut?: string;
  onSearch: () => void;
  onNewThread: () => void;
  onAddProject: () => void;
}) {
  return (
    <HStack gap={1} vAlign="center">
      <StackItem size="fill">
        <Button
          variant="ghost"
          width="100%"
          label="Search"
          onClick={onSearch}
          xstyle={[styles.searchButton, styles.outlined]}
        >
          <HStack
            as="span"
            align="center"
            gap={2}
            xstyle={styles.searchContent}
          >
            <Icon icon={Search} size="sm" />
            <Text>Search</Text>
            <StackItem size="fill" />
            {searchKeys && <Kbd keys={searchKeys} />}
          </HStack>
        </Button>
      </StackItem>
      <Button
        variant="ghost"
        isIconOnly
        label="New thread"
        tooltip={
          newThreadShortcut ? `New thread (${newThreadShortcut})` : "New thread"
        }
        icon={<Icon icon={SquarePen} size="sm" />}
        onClick={onNewThread}
        xstyle={styles.outlined}
      />
      <Button
        variant="ghost"
        isIconOnly
        label="Add project"
        tooltip="Add project"
        icon={<Icon icon={FolderPlus} size="sm" />}
        onClick={onAddProject}
        xstyle={styles.outlined}
      />
    </HStack>
  );
}
