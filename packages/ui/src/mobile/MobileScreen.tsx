import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import {
  Layout,
  LayoutContent,
  LayoutFooter,
  LayoutHeader,
} from "@astryxdesign/core/Layout";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { phoneSizes } from "./phone.stylex";

const styles = stylex.create({ bar: { minHeight: phoneSizes.touch } });

// A phone screen's frame: a bar with where you are and at most two buttons, over the content, which scrolls. The phone's top band.
export function MobileScreen({
  title,
  heading,
  subtitle,
  onBack,
  titleEnd,
  end,
  padding = 4,
  isScrollable = true,
  footer,
  hasFooterDivider = true,
  children,
}: {
  title: string;
  // Right after the title, such as a badge.
  titleEnd?: ReactNode;
  // Takes the title's place, for one that does something.
  heading?: ReactNode;
  subtitle?: ReactNode;
  // Android's own back does the same.
  onBack?: () => void;
  end?: ReactNode;
  padding?: 0 | 4;
  // Off for content that scrolls by itself.
  isScrollable?: boolean;
  // Stays under the content.
  footer?: ReactNode;
  // Off for what has a frame of its own, such as the message box.
  hasFooterDivider?: boolean;
  children: ReactNode;
}) {
  return (
    <Layout
      height="fill"
      header={
        <LayoutHeader hasDivider padding={1}>
          <HStack align="center" xstyle={styles.bar}>
            {onBack && (
              <IconButton
                variant="ghost"
                size="lg"
                label="Back"
                icon={<Icon icon={ArrowLeft} size="lg" />}
                onClick={onBack}
              />
            )}
            <StackItem size="fill">
              {heading ?? (
                <VStack paddingInline={onBack ? 1 : 3}>
                  <HStack gap={2} align="center">
                    <Text type="large" maxLines={1}>
                      {title}
                    </Text>
                    {titleEnd}
                  </HStack>
                  {subtitle && (
                    <Text type="supporting" color="secondary" maxLines={1}>
                      {subtitle}
                    </Text>
                  )}
                </VStack>
              )}
            </StackItem>
            {end}
          </HStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent
          padding={padding}
          isScrollable={isScrollable}
          role="main"
          aria-label={title}
        >
          {children}
        </LayoutContent>
      }
      footer={
        footer && (
          <LayoutFooter hasDivider={hasFooterDivider} padding={2}>
            {footer}
          </LayoutFooter>
        )
      }
    />
  );
}
