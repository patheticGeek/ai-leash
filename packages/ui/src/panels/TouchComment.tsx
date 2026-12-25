import { lineLabel } from "@ai-leash/core/workspace";
import { Card } from "@astryxdesign/core/Card";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { sizeVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { EllipsisVertical } from "lucide-react";
import Markdown from "../primitives/Markdown";

const styles = stylex.create({
  around: { padding: spacingVars["--spacing-2"] },
  header: {
    minHeight: sizeVars["--size-element-lg"],
    paddingInlineStart: spacingVars["--spacing-4"],
  },
  body: {
    paddingInline: spacingVars["--spacing-4"],
    paddingBlockEnd: spacingVars["--spacing-4"],
  },
});

// A draft review comment under its lines, on the phone: `CommentThread` for a
// finger. It's written and changed in a sheet, which its ⋮ opens.
export function TouchComment({
  startLine,
  endLine,
  body,
  isOutdated = false,
  isRemoved = false,
  onOpen,
}: {
  startLine: number;
  endLine: number;
  body: string;
  isOutdated?: boolean;
  isRemoved?: boolean;
  // Left out for one that can only be read.
  onOpen?: () => void;
}) {
  const where = `${isRemoved ? "removed " : ""}${lineLabel(startLine, endLine)}`;
  return (
    <VStack xstyle={styles.around}>
      <Card padding={0}>
        <HStack align="center" xstyle={styles.header}>
          <StackItem size="fill">
            <Text type="supporting" color="secondary" maxLines={1}>
              {`Comment on ${where}${isOutdated ? " · outdated, the code changed" : ""}`}
            </Text>
          </StackItem>
          {onOpen && (
            <IconButton
              variant="ghost"
              size="lg"
              label="Comment actions"
              aria-haspopup="dialog"
              icon={
                <Icon icon={EllipsisVertical} size="lg" color="secondary" />
              }
              onClick={onOpen}
            />
          )}
        </HStack>
        <VStack xstyle={styles.body}>
          <Markdown content={body} />
        </VStack>
      </Card>
    </VStack>
  );
}
