import { IconButton } from "@astryxdesign/core/IconButton";
import { Layout, LayoutContent, LayoutHeader } from "@astryxdesign/core/Layout";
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
  end,
  padding = 4,
  children,
}: {
  title: string;
  // Takes the title's place, for one that does something.
  heading?: ReactNode;
  subtitle?: string;
  // Android's own back does the same.
  onBack?: () => void;
  end?: ReactNode;
  padding?: 0 | 4;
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
                  <Text size="lg" maxLines={1}>
                    {title}
                  </Text>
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
        <LayoutContent padding={padding} role="main" aria-label={title}>
          {children}
        </LayoutContent>
      }
    />
  );
}
