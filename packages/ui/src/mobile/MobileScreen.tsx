import { IconButton } from "@astryxdesign/core/IconButton";
import {
  Layout,
  LayoutContent,
  LayoutFooter,
  LayoutHeader,
} from "@astryxdesign/core/Layout";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";

// A phone screen's frame: a bar with where you are and at most one or two
// actions, over the content, which scrolls. The phone's top band.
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
  children,
}: {
  title: string;
  // Right after the title, such as a badge.
  titleEnd?: ReactNode;
  // Takes the title's place, for one that does something.
  heading?: ReactNode;
  subtitle?: string;
  // Android's own back does the same.
  onBack?: () => void;
  end?: ReactNode;
  padding?: 0 | 4;
  // Off for content that scrolls by itself.
  isScrollable?: boolean;
  // Stays under the content.
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Layout
      height="fill"
      header={
        <LayoutHeader hasDivider padding={2}>
          <HStack gap={2} align="center">
            {onBack && (
              <IconButton
                variant="ghost"
                size="lg"
                label="Back"
                icon={<ArrowLeft size={20} />}
                onClick={onBack}
              />
            )}
            <StackItem size="fill">
              {heading ?? (
                <VStack gap={0} paddingInline={onBack ? 0 : 2}>
                  <HStack gap={2} align="center">
                    <Text size="lg" maxLines={1}>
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
          <LayoutFooter hasDivider padding={2}>
            {footer}
          </LayoutFooter>
        )
      }
    />
  );
}
