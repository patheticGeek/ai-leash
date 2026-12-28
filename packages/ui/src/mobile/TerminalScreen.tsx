import type { TerminalKey, TerminalModifiers } from "@ai-leash/core/workspace";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import * as stylex from "@stylexjs/stylex";
import { ArrowDownToLine, Ellipsis, Plus } from "lucide-react";
import { type Ref, useState } from "react";
import { TerminalBox } from "../panels/HostBox";
import { useCopyToClipboard } from "../primitives/useCopyToClipboard";
import { AccessLine } from "./AccessLine";
import { ConnectionBanner } from "./ConnectionBanner";
import type { MobileConnection } from "./computers";
import { MobileScreen } from "./MobileScreen";
import type { OnSheetChange } from "./PhoneSheet";
import { TerminalKeys } from "./TerminalKeys";
import { TerminalMenuSheet, TerminalRenameSheet } from "./TerminalSheets";
import type { TerminalSheet } from "./terminalSheets";

const styles = stylex.create({
  // A drag on it scrolls the terminal, which the app does, not the page.
  terminal: { height: "100%", minHeight: 0, touchAction: "none" },
});

export interface TerminalScreenProps {
  connection: MobileConnection;
  // What the desktop would call its tab.
  title: string;
  // Whose checkout it is: a thread's title, or a project's name.
  subtitle: string;
  // A program is running in it.
  isBusy: boolean;
  // The name the user gave it.
  name?: string;
  automaticTitle: string;
  // Why it can't be typed into from this phone.
  cannotUse?: string;
  // The app puts the terminal itself into this.
  boxRef: Ref<HTMLDivElement>;
  // Its end is on screen: it's followed there.
  isAtEnd: boolean;
  onScrollToEnd: () => void;
  // All that it has said, for copying.
  outputText: () => string;
  // Which of them are on for the next key.
  modifiers: TerminalModifiers;
  onModifiersChange: (modifiers: TerminalModifiers) => void;
  onKey: (key: TerminalKey) => void;
  // Another one, in the same checkout.
  onNew: () => void;
  // Null: the automatic title again.
  onRename: (name: string | null) => void;
  // Ends its shell.
  onClose: () => void;
  sheet: TerminalSheet | null;
  onSheetChange: OnSheetChange<TerminalSheet>;
  onBack: () => void;
  onRetry: () => void;
  // Once it's offline.
  onConnect: () => void;
}

// A shell on the computer, typed into straight: the desktop's terminal tab.
export function TerminalScreen({
  connection,
  title,
  subtitle,
  isBusy,
  name,
  automaticTitle,
  cannotUse,
  boxRef,
  isAtEnd,
  onScrollToEnd,
  outputText,
  modifiers,
  onModifiersChange,
  onKey,
  onNew,
  onRename,
  onClose,
  sheet,
  onSheetChange,
  onBack,
  onRetry,
  onConnect,
}: TerminalScreenProps) {
  const { copy } = useCopyToClipboard();
  const [forms, setForms] = useState(0);
  const toEnd = !isAtEnd && (
    <IconButton
      variant="secondary"
      size="lg"
      label="Go to the end"
      icon={<Icon icon={ArrowDownToLine} size="lg" />}
      onClick={onScrollToEnd}
    />
  );
  return (
    <MobileScreen
      title={title}
      titleEnd={isBusy && <StatusDot variant="warning" label="Running" />}
      subtitle={subtitle}
      onBack={onBack}
      padding={0}
      isScrollable={false}
      end={
        !cannotUse && (
          <HStack>
            <IconButton
              variant="ghost"
              size="lg"
              label="New terminal"
              icon={<Icon icon={Plus} size="lg" />}
              onClick={onNew}
            />
            <IconButton
              variant="ghost"
              size="lg"
              label="Terminal options"
              icon={<Icon icon={Ellipsis} size="lg" />}
              onClick={() => onSheetChange("menu")}
            />
          </HStack>
        )
      }
      footer={
        cannotUse ? (
          <AccessLine
            reason={cannotUse}
            isOpen={sheet === "access"}
            onOpenChange={(isOpen) => onSheetChange(isOpen ? "access" : null)}
          />
        ) : (
          <HStack gap={2}>
            <StackItem size="fill">
              <TerminalKeys
                modifiers={modifiers}
                onModifiersChange={onModifiersChange}
                onKey={onKey}
              />
            </StackItem>
            {toEnd}
          </HStack>
        )
      }
    >
      <ConnectionBanner
        connection={connection}
        onRetry={onRetry}
        onConnect={onConnect}
      />
      <VStack xstyle={styles.terminal}>
        <TerminalBox ref={boxRef} isWide />
      </VStack>
      <TerminalMenuSheet
        title={title}
        isNamed={name !== undefined}
        isOpen={sheet === "menu"}
        onClose={() => onSheetChange(null)}
        onRename={() => {
          setForms((n) => n + 1);
          onSheetChange("rename");
        }}
        onUseAutomaticTitle={() => {
          onRename(null);
          onSheetChange(null);
        }}
        onCopy={() => {
          void copy(outputText());
          onSheetChange(null);
        }}
        onCloseTerminal={onClose}
      />
      <TerminalRenameSheet
        key={forms}
        name={name ?? ""}
        automaticTitle={automaticTitle}
        isOpen={sheet === "rename"}
        // With the menu under it.
        onClose={() => onSheetChange(null, true)}
        onSave={onRename}
      />
    </MobileScreen>
  );
}
