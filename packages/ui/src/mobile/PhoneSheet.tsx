import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { colorVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { phoneSizes } from "./phone.stylex";

const HANDLE = spacingVars["--spacing-6"];

const styles = stylex.create({
  // Stays while the rows scroll, clear of the handle over it.
  top: {
    position: "sticky",
    insetBlockStart: 0,
    zIndex: 1,
    marginBlockStart: `calc(-1 * ${HANDLE})`,
    paddingBlockStart: HANDLE,
    paddingBlockEnd: spacingVars["--spacing-1"],
    backgroundColor: colorVars["--color-background-surface"],
  },
  title: {
    minHeight: phoneSizes.touch,
    paddingInline: spacingVars["--spacing-4"],
  },
  hasBack: { paddingInlineStart: spacingVars["--spacing-1"] },
  under: {
    paddingInline: spacingVars["--spacing-4"],
    paddingBlockEnd: spacingVars["--spacing-2"],
  },
  body: { paddingBlockEnd: spacingVars["--spacing-4"] },
  form: { paddingInline: spacingVars["--spacing-4"] },
});

export interface PhoneSheetProps {
  isOpen: boolean;
  // A drag down, a tap beside it or Escape. Android's back is the app's.
  onClose: () => void;
  title: string;
  // It's a page of a sheet: the one it was opened from.
  onBack?: () => void;
  // Stays under the title, such as a search.
  top?: ReactNode;
  // As high as what's in it, or nearly the whole screen: for a list that's long
  // or on its way, or a text to write over the keyboard.
  height?: "hug" | "tall";
  // It holds something typed, which a slip mustn't throw away.
  isForm?: boolean;
  // Off for one that's about what's behind it, which can still be used then.
  hasScrim?: boolean;
  children: ReactNode;
}

// The phone's sheet, for what a desktop has menus, popovers and dialogs for: a
// handle, a title, and then one thing per row (`PhoneRows`, edge to edge).
// Nothing opens over it: a row that leads on to more has its page take the
// sheet's place, with Back at the top.
export function PhoneSheet({
  isOpen,
  onClose,
  title,
  onBack,
  top,
  height = "hug",
  isForm = false,
  hasScrim = true,
  children,
}: PhoneSheetProps) {
  return (
    <BottomSheet
      isOpen={isOpen}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      label={title}
      height={height}
      padding={0}
      hasScrim={hasScrim}
      purpose={isForm ? "form" : "info"}
    >
      <VStack xstyle={styles.top}>
        <HStack
          align="center"
          xstyle={[styles.title, onBack && styles.hasBack]}
        >
          {onBack && (
            <IconButton
              variant="ghost"
              size="lg"
              label="Back"
              icon={<ArrowLeft size={24} />}
              onClick={onBack}
            />
          )}
          <StackItem size="fill">
            <Text type="large" as="h2" maxLines={2}>
              {title}
            </Text>
          </StackItem>
        </HStack>
        {top && <VStack xstyle={styles.under}>{top}</VStack>}
      </VStack>
      <VStack xstyle={styles.body}>{children}</VStack>
    </BottomSheet>
  );
}

/** Closes the sheet that's open (null), which for a page is a step back to where
 * it was opened from, or opens another. `isAll`: the whole sheet goes, with the
 * pages under this one. */
export type OnSheetChange<S extends string> = (
  sheet: S | null,
  isAll?: boolean,
) => void;

/** What isn't a list of rows in a sheet: fields, a text, its buttons. */
export function SheetForm({
  onSubmit,
  children,
}: {
  onSubmit?: () => void;
  children: ReactNode;
}) {
  return (
    <VStack
      gap={4}
      xstyle={styles.form}
      {...(onSubmit && {
        as: "form",
        onSubmit: (e: { preventDefault: () => void }) => {
          e.preventDefault();
          onSubmit();
        },
      })}
    >
      {children}
    </VStack>
  );
}
