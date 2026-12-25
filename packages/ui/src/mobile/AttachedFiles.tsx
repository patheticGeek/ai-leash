import type { Attachment } from "@ai-leash/core/types";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import {
  colorVars,
  radiusVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { FileText, ImageIcon, X } from "lucide-react";
import type { MessageUpload } from "./MessageBox";
import { phoneSizes } from "./phone.stylex";

const styles = stylex.create({
  // More than fit go on sideways.
  files: {
    overflowX: "auto",
    paddingInline: spacingVars["--spacing-3"],
    paddingBlockStart: spacingVars["--spacing-3"],
    flexShrink: 0,
  },
  file: {
    height: phoneSizes.thumbnail,
    maxWidth: "13rem",
    flexShrink: 0,
    paddingInlineStart: spacingVars["--spacing-3"],
    borderRadius: radiusVars["--radius-element"],
    backgroundColor: colorVars["--color-neutral"],
  },
  name: { minWidth: 0 },
});

// What goes with a message, over its text: each with a way to take it out, and
// one that's still on its way with how far it is.
export function AttachedFiles({
  attachments,
  uploads,
  onRemove,
  onCancel,
}: {
  attachments: readonly Attachment[];
  uploads: readonly MessageUpload[];
  onRemove: (id: string) => void;
  onCancel: (key: string) => void;
}) {
  const files = [
    ...attachments.map(({ id, name, kind }) => ({
      key: id,
      name,
      icon: kind === "image" ? ImageIcon : FileText,
      state: undefined,
      label: `Remove ${name}`,
      onClick: () => onRemove(id),
    })),
    ...uploads.map(({ key, name, progress }) => ({
      key,
      name,
      icon: FileText,
      state: `${Math.round(progress * 100)}%`,
      label: `Cancel ${name}`,
      onClick: () => onCancel(key),
    })),
  ];
  return (
    <HStack
      gap={2}
      role="list"
      aria-label="Attached files"
      xstyle={styles.files}
    >
      {files.map(({ key, name, icon, state, label, onClick }) => (
        <HStack key={key} role="listitem" align="center" xstyle={styles.file}>
          <Icon icon={icon} size="md" color="secondary" />
          <StackItem size="fill" xstyle={styles.name}>
            <VStack paddingInline={2}>
              <Text type="supporting" color="primary" maxLines={2}>
                {name}
              </Text>
              {state && (
                <Text type="supporting" color="secondary" hasTabularNumbers>
                  {state}
                </Text>
              )}
            </VStack>
          </StackItem>
          <IconButton
            variant="ghost"
            size="lg"
            label={label}
            icon={<Icon icon={X} size="md" color="secondary" />}
            onClick={onClick}
          />
        </HStack>
      ))}
    </HStack>
  );
}
