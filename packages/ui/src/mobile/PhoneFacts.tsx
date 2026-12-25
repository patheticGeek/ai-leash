import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { Check, Copy } from "lucide-react";
import type { ReactNode } from "react";
import { useCopyToClipboard } from "../primitives/useCopyToClipboard";
import { phoneSizes } from "./phone.stylex";

const styles = stylex.create({
  fact: {
    minHeight: phoneSizes.quietRow,
    paddingInline: spacingVars["--spacing-4"],
  },
  copyable: {
    minHeight: phoneSizes.touch,
    paddingInlineEnd: spacingVars["--spacing-1"],
  },
  name: { flexShrink: 0 },
  // A branch's name has nowhere to break.
  value: { minWidth: 0, overflowWrap: "anywhere" },
});

export interface PhoneFact {
  name: string;
  // Left out, so is the row.
  value?: ReactNode;
  // It can be copied, as this.
  copyText?: string;
}

// What there's to know and nothing to do about: a name and its value a row.
export function PhoneFacts({
  label,
  facts,
}: {
  label: string;
  facts: readonly PhoneFact[];
}) {
  const { copy, copiedKey } = useCopyToClipboard<string>();
  return (
    <VStack role="list" aria-label={label}>
      {facts.map(
        ({ name, value, copyText }) =>
          value && (
            <HStack
              key={name}
              role="listitem"
              gap={4}
              align="center"
              xstyle={[styles.fact, copyText !== undefined && styles.copyable]}
            >
              <Text color="secondary" xstyle={styles.name}>
                {name}
              </Text>
              <StackItem size="fill" xstyle={styles.value}>
                {typeof value === "string" ? (
                  <Text justify="end" maxLines={2} hasTabularNumbers>
                    {value}
                  </Text>
                ) : (
                  <HStack hAlign="end">{value}</HStack>
                )}
              </StackItem>
              {copyText !== undefined && (
                <IconButton
                  variant="ghost"
                  size="lg"
                  label={
                    copiedKey === name ? "Copied" : `Copy ${name.toLowerCase()}`
                  }
                  icon={
                    <Icon
                      icon={copiedKey === name ? Check : Copy}
                      size="md"
                      color="secondary"
                    />
                  }
                  onClick={() => copy(copyText, name)}
                />
              )}
            </HStack>
          ),
      )}
    </VStack>
  );
}
