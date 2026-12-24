import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { ReactNode } from "react";

/** One of the parts of a sheet, under its name. */
export function SheetPart({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <VStack gap={2}>
      <Text type="label">{label}</Text>
      {children}
    </VStack>
  );
}
