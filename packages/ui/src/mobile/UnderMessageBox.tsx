import { Button } from "@astryxdesign/core/Button";
import { Icon, type IconType } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { sizeVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { FolderGit2, FolderPlus, GitBranch } from "lucide-react";
import type { CheckoutName } from "./checkoutPick";

const styles = stylex.create({
  row: { minHeight: sizeVars["--size-element-sm"] },
  // Each gives way, the longer the more, as the desktop's pickers do.
  part: { flexShrink: 1, minWidth: 0, display: "flex" },
  button: { minWidth: 0, paddingInline: spacingVars["--spacing-2"] },
  worktree: { flexShrink: 1, minWidth: 0 },
  names: { minWidth: 0 },
  icon: { flexShrink: 0 },
});

export interface WorksIn extends CheckoutName {
  // It's only made once the thread starts, and its branch is fixed until then.
  isNew?: boolean;
  // Where the worktree is picked. Left out where it never can be, as in a
  // project thread. While a turn runs, what opens says so.
  onOpen?: () => void;
  // Where the branch is switched. Left out where it can only be read.
  onOpenBranch?: () => void;
  // Has it work in a new one, on a new branch with a name of its own. Left out
  // where the worktree can't be changed.
  onQuickNew?: () => void;
  // Not just now.
  isQuickNewDisabled?: boolean;
}

// The line under a message box, as the desktop's: the worktree the thread works
// in on the left, its branch on the right. Each opens where it's changed.
export function UnderMessageBox({
  worksIn,
  isDisabled = false,
}: {
  // Null where git knows nothing of it.
  worksIn: WorksIn | null;
  isDisabled?: boolean;
}) {
  if (!worksIn) return null;
  const { name, branch, isNew = false, onOpen } = worksIn;
  const { onOpenBranch, onQuickNew, isQuickNewDisabled = false } = worksIn;
  return (
    <HStack
      role="group"
      aria-label="Checkout"
      align="center"
      justify="between"
      gap={3}
      xstyle={styles.row}
    >
      <HStack gap={1} align="center" xstyle={styles.worktree}>
        <Part
          label="Worktree"
          icon={isNew ? FolderPlus : FolderGit2}
          text={name}
          onOpen={onOpen}
          isDisabled={isDisabled}
        />
        {onQuickNew && (
          <IconButton
            variant="ghost"
            size="sm"
            label="New worktree"
            tooltip="New worktree on a new branch"
            icon={<Icon icon={FolderPlus} size="sm" color="secondary" />}
            isDisabled={isDisabled || isQuickNewDisabled}
            onClick={onQuickNew}
            xstyle={styles.icon}
          />
        )}
      </HStack>
      <Part
        label="Branch"
        icon={GitBranch}
        text={branch ?? "detached"}
        onOpen={onOpenBranch}
        isFixed={isNew}
        isDisabled={isDisabled}
      />
    </HStack>
  );
}

function Part({
  label,
  icon,
  text,
  onOpen,
  isFixed = false,
  isDisabled,
}: {
  label: string;
  icon: IconType;
  text: string;
  onOpen?: () => void;
  // Shown as something that can't be changed for now.
  isFixed?: boolean;
  isDisabled: boolean;
}) {
  const content = (
    <HStack gap={1} align="center" xstyle={styles.names}>
      <Icon icon={icon} size="sm" color="secondary" xstyle={styles.icon} />
      <Text
        type="supporting"
        color="secondary"
        maxLines={1}
        hasTruncateTooltip={false}
      >
        {text}
      </Text>
    </HStack>
  );
  return (
    <StackItem xstyle={styles.part}>
      {onOpen || isFixed ? (
        <Button
          variant="ghost"
          size="sm"
          label={`${label}: ${text}`}
          aria-haspopup="dialog"
          isDisabled={isDisabled || isFixed}
          onClick={onOpen}
          xstyle={styles.button}
        >
          {content}
        </Button>
      ) : (
        <HStack
          role="group"
          aria-label={`${label}: ${text}`}
          align="center"
          xstyle={styles.button}
        >
          {content}
        </HStack>
      )}
    </StackItem>
  );
}
