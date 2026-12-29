import type { GitWorktree } from "@ai-leash/core/types";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { FolderGit2, GitBranch } from "lucide-react";
import { worktreePlace } from "./worktreePlace";

// Where something works, as a quiet line of its own in a row: for what works
// somewhere else than what's around it.
export function WorktreeLine({ worktree }: { worktree: GitWorktree }) {
  return (
    <HStack gap={1} vAlign="center">
      <Icon
        icon={worktree.isPrimary ? FolderGit2 : GitBranch}
        size="xsm"
        color="secondary"
      />
      <Text type="supporting" color="secondary" maxLines={1}>
        {worktreePlace(worktree)}
      </Text>
    </HStack>
  );
}
