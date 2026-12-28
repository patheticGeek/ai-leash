import type { Action, BackgroundTerminal } from "@ai-leash/core/types";
import { bgTerminalState, runState } from "@ai-leash/core/workspace";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import * as stylex from "@stylexjs/stylex";
import {
  ArrowDownToLine,
  Check,
  Copy,
  Ellipsis,
  Play,
  Square,
  SquareTerminal,
} from "lucide-react";
import { type Ref, useState } from "react";
import { TerminalBox } from "../panels/HostBox";
import { PanelEmptyState } from "../panels/PanelStates";
import { useCopyToClipboard } from "../primitives/useCopyToClipboard";
import { AccessLine } from "./AccessLine";
import { ActionFormSheet, ActionMenuSheet } from "./ActionSheets";
import { ConnectionBanner } from "./ConnectionBanner";
import type { MobileConnection } from "./computers";
import { MobileScreen } from "./MobileScreen";
import type { OnSheetChange } from "./PhoneSheet";
import type { OutputSheet } from "./terminalsTool";

const styles = stylex.create({
  // A drag on it scrolls the terminal, which the app does, not the page.
  terminal: { height: "100%", minHeight: 0, touchAction: "none" },
});

/** What the desktop can do with what ran: an Action of the checkout, or a
 * background terminal of the agent's. */
export type OutputSubject =
  | {
      type: "action";
      // Null until it's known.
      action: Action | null;
      // Runs it, or stops it while it runs.
      onToggle: (action: Action) => void;
      /** Rejects when it can't be saved, which the app says why. */
      onSave: (
        id: string | null,
        name: string,
        command: string,
      ) => Promise<void>;
      onDelete: (action: Action) => void;
    }
  | {
      type: "terminal";
      terminal: BackgroundTerminal | null;
      onStop: (id: string) => void;
    };

export interface OutputScreenProps {
  connection: MobileConnection;
  // Whose checkout it is: a thread's title, or a project's name.
  subtitle: string;
  subject: OutputSubject;
  // Why there's nothing to show: it's gone.
  error: string | null;
  // Why it can't be run, stopped or changed from this phone.
  cannotChange?: string;
  // The app puts the terminal itself into this.
  boxRef: Ref<HTMLDivElement>;
  // Its end is on screen: it's followed there.
  isAtEnd: boolean;
  onScrollToEnd: () => void;
  // All that it has said, for copying.
  outputText: () => string;
  sheet: OutputSheet | null;
  onSheetChange: OnSheetChange<OutputSheet>;
  onBack: () => void;
  onRetry: () => void;
  // Once it's offline.
  onConnect: () => void;
}

// What runs, or ran, in one of the computer's terminals, to look at: the
// desktop's Action tab or background terminal tab.
export function OutputScreen({
  connection,
  subtitle,
  subject,
  error,
  cannotChange,
  boxRef,
  isAtEnd,
  onScrollToEnd,
  outputText,
  sheet,
  onSheetChange,
  onBack,
  onRetry,
  onConnect,
}: OutputScreenProps) {
  const { copy, copied } = useCopyToClipboard();
  const [forms, setForms] = useState(0);
  const action = subject.type === "action" ? subject.action : null;
  const terminal = subject.type === "terminal" ? subject.terminal : null;
  const canChange = !cannotChange;

  const run = action && runState(action);
  const bg = terminal && bgTerminalState(terminal);
  const title = action?.name ?? terminal?.title ?? terminal?.command ?? "";
  const dot = run
    ? { variant: run.tone, label: run.label, isPulsing: run.isRunning }
    : bg
      ? {
          variant: bg.tone,
          label: bg.label,
          isPulsing: terminal?.status === "running",
        }
      : null;

  const primary =
    subject.type === "action" && action && run
      ? {
          label: run.isRunning ? "Stop action" : "Run action",
          icon: run.isRunning ? Square : Play,
          onClick: () => subject.onToggle(action),
        }
      : subject.type === "terminal" && terminal?.status === "running"
        ? {
            label: "Stop terminal",
            icon: Square,
            onClick: () => subject.onStop(terminal.id),
          }
        : null;

  return (
    <MobileScreen
      title={title}
      titleEnd={dot && <StatusDot {...dot} />}
      subtitle={subtitle}
      onBack={onBack}
      padding={0}
      isScrollable={false}
      end={
        !error && (
          <HStack>
            <IconButton
              variant="ghost"
              size="lg"
              label="Copy output"
              icon={<Icon icon={copied ? Check : Copy} size="lg" />}
              onClick={() => void copy(outputText())}
            />
            {action && canChange && (
              <IconButton
                variant="ghost"
                size="lg"
                label={`${action.name} options`}
                icon={<Icon icon={Ellipsis} size="lg" />}
                onClick={() => onSheetChange("menu")}
              />
            )}
          </HStack>
        )
      }
      footer={
        !error && (
          <VStack gap={1}>
            {cannotChange && subject.type === "action" && (
              <AccessLine
                reason={cannotChange}
                isOpen={sheet === "access"}
                onOpenChange={(isOpen) =>
                  onSheetChange(isOpen ? "access" : null)
                }
              />
            )}
            <HStack gap={2} hAlign="end">
              {primary && canChange && (
                <StackItem size="fill">
                  <Button
                    variant="secondary"
                    size="lg"
                    width="100%"
                    label={primary.label}
                    icon={<Icon icon={primary.icon} size="md" />}
                    onClick={primary.onClick}
                  />
                </StackItem>
              )}
              <IconButton
                variant="secondary"
                size="lg"
                label="Go to the end"
                icon={<Icon icon={ArrowDownToLine} size="lg" />}
                isDisabled={isAtEnd}
                onClick={onScrollToEnd}
              />
            </HStack>
          </VStack>
        )
      }
    >
      <ConnectionBanner
        connection={connection}
        onRetry={onRetry}
        onConnect={onConnect}
      />
      {error ? (
        <PanelEmptyState
          icon={SquareTerminal}
          title="No output"
          description={error}
        />
      ) : (
        <VStack xstyle={styles.terminal}>
          <TerminalBox ref={boxRef} />
        </VStack>
      )}
      {subject.type === "action" && (
        <>
          <ActionMenuSheet
            action={action}
            isOpen={sheet === "menu" && action !== null}
            onClose={() => onSheetChange(null)}
            onToggle={() => {
              if (!action) return;
              onSheetChange(null);
              subject.onToggle(action);
            }}
            onEdit={() => {
              setForms((n) => n + 1);
              onSheetChange("edit");
            }}
            onDelete={() => {
              if (action) subject.onDelete(action);
            }}
          />
          <ActionFormSheet
            key={forms}
            action={action}
            isOpen={sheet === "edit" && action !== null}
            // With the menu under it.
            onClose={() => onSheetChange(null, true)}
            onSave={subject.onSave}
          />
        </>
      )}
    </MobileScreen>
  );
}
