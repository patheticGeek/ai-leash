import type { ListedProject } from "@ai-leash/core/remote";
import type { StartingContext } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { Link } from "@astryxdesign/core/Link";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import { ChevronDown, FolderGit2, GitBranchPlus } from "lucide-react";
import { useRef } from "react";
import type { HeroHint } from "../composer/NewThreadHero";
import StartsWithRow from "../composer/StartsWithRow";
import { CheckoutSheet } from "./CheckoutSheet";
import { ConnectionBanner } from "./ConnectionBanner";
import {
  type CheckoutPick,
  checkoutLabel,
  type ProjectCheckouts,
} from "./checkoutPick";
import type { MobileConnection } from "./computers";
import { ErrorBanner } from "./ErrorBanner";
import {
  MessageBox,
  type MessageBoxHandle,
  type MessageBoxProps,
} from "./MessageBox";
import {
  type MessageSheet,
  MessageSheets,
  type MessageSheetsProps,
} from "./MessageSheets";
import { MobileScreen } from "./MobileScreen";
import { ProjectSheet } from "./ProjectSheet";
import type { UsagePartsProps } from "./UsageParts";

const styles = stylex.create({
  // What there is sits right over the message box, near the thumb. It scrolls
  // when the keyboard leaves it too little room.
  column: { minHeight: "100%" },
  rest: { flexGrow: 1 },
  // Truncates rather than pushing its chevron off the screen.
  picker: { maxWidth: "100%", minWidth: 0 },
});

/** What's open over it. One at a time, each its own step back. */
export type NewThreadSheet = "project" | "checkout" | MessageSheet;

/** Writing its first message: the message box, less what only a thread that's
 * there has. */
export interface NewThreadWriting
  extends Pick<
      MessageBoxProps,
      | "value"
      | "onChange"
      | "onSend"
      | "attachments"
      | "uploads"
      | "onCancelUpload"
      | "onRemoveAttachment"
      | "onMentionQuery"
      | "mentions"
      | "isHelpOpen"
      | "onCloseHelp"
    >,
    Pick<
      MessageSheetsProps,
      | "options"
      | "onPick"
      | "models"
      | "modelsError"
      | "onReloadModels"
      | "onTakePhoto"
      | "onPickPhotos"
      | "onPickFiles"
    > {
  // It was sent, and the computer hasn't said yet that the thread is there.
  isStarting: boolean;
  // Why it couldn't start, or something else that didn't work.
  error: string | null;
  onDismissError: () => void;
}

export interface NewThreadScreenProps extends Pick<UsagePartsProps, "quotas"> {
  connection: MobileConnection;
  // The computer's.
  projects: readonly ListedProject[];
  // Null for no project.
  projectId: string | null;
  onProjectChange: (projectId: string | null) => void;
  // Null while they aren't known, and for a project without git: there's
  // nothing to pick then.
  checkouts: ProjectCheckouts | null;
  checkout: CheckoutPick;
  onCheckoutChange: (checkout: CheckoutPick) => void;
  // Opens the project's branches and worktrees. Left out where there are none to
  // see.
  onManageCheckouts?: () => void;
  suggestBranch: () => string;
  // Null until the computer has said.
  startsWith: StartingContext | null;
  hint: HeroHint | null;
  // Null when none can be started from here, with why, once it's known.
  writing: NewThreadWriting | null;
  cannotWrite?: string;
  sheet: NewThreadSheet | null;
  // Null closes the one that's open.
  onSheetChange: (sheet: NewThreadSheet | null) => void;
  onBack: () => void;
  onRetry: () => void;
  // Once it's offline.
  onConnect: () => void;
}

const nothing = () => {};

// Starting a thread, the message first: all else is picked already, as the
// desktop's new-thread screen would have it, and can be picked anew.
export function NewThreadScreen({
  connection,
  projects,
  projectId,
  onProjectChange,
  checkouts,
  checkout,
  onCheckoutChange,
  onManageCheckouts,
  suggestBranch,
  startsWith,
  hint,
  writing,
  cannotWrite,
  quotas,
  sheet,
  onSheetChange,
  onBack,
  onRetry,
  onConnect,
}: NewThreadScreenProps) {
  const messageBox = useRef<MessageBoxHandle>(null);
  const options = writing?.options ?? null;
  const project = projects.find((p) => p.id === projectId);
  const projectName = projectId === null ? "No project" : project?.name;
  const isStarting = writing?.isStarting ?? false;
  const sheetProps = (name: NewThreadSheet) => ({
    isOpen: sheet === name,
    onOpenChange: (isOpen: boolean) => {
      if (!isOpen && sheet === name) onSheetChange(null);
    },
  });
  return (
    <MobileScreen
      title="New thread"
      onBack={onBack}
      padding={0}
      footer={
        writing ? (
          <VStack gap={1}>
            {writing.error && (
              <ErrorBanner
                message={writing.error}
                onDismiss={writing.onDismissError}
              />
            )}
            <MessageBox
              ref={messageBox}
              {...writing}
              placeholder="Describe the work"
              hasAutoFocus
              isSending={isStarting}
              isRunning={false}
              onStop={nothing}
              queue={[]}
              onOpenQueued={nothing}
              onSendQueuedNow={nothing}
              onRemoveQueued={nothing}
              onOpenOptions={() => onSheetChange("options")}
              onAttach={() => onSheetChange("attach")}
            />
            {isStarting ? (
              <Text type="supporting" color="secondary" role="status">
                {checkout.kind === "new" && checkouts
                  ? "Making the worktree and starting the thread…"
                  : "Starting the thread…"}
              </Text>
            ) : (
              checkouts && (
                <HStack>
                  <Button
                    variant="ghost"
                    label={checkoutLabel(checkout, checkouts)}
                    aria-haspopup="dialog"
                    aria-expanded={sheet === "checkout"}
                    icon={
                      <Icon
                        icon={
                          checkout.kind === "new" ? GitBranchPlus : FolderGit2
                        }
                        size="sm"
                      />
                    }
                    endContent={<Icon icon={ChevronDown} size="sm" />}
                    xstyle={styles.picker}
                    onClick={() => onSheetChange("checkout")}
                  />
                </HStack>
              )
            )}
          </VStack>
        ) : (
          cannotWrite && (
            <Text type="supporting" color="secondary" justify="center">
              {cannotWrite}
            </Text>
          )
        )
      }
    >
      <VStack xstyle={styles.column}>
        <ConnectionBanner
          connection={connection}
          onRetry={onRetry}
          onConnect={onConnect}
        />
        <VStack gap={4} padding={4} vAlign="end" xstyle={styles.rest}>
          <VStack gap={1}>
            <HStack align="center" wrap="wrap">
              <Text type="large" as="h2" textWrap="nowrap">
                New thread in
              </Text>
              <Button
                variant="ghost"
                size="lg"
                label={`Project: ${projectName ?? "Unknown"}`}
                aria-haspopup="dialog"
                aria-expanded={sheet === "project"}
                isDisabled={!writing || isStarting}
                endContent={<Icon icon={ChevronDown} size="sm" />}
                xstyle={styles.picker}
                onClick={() => onSheetChange("project")}
              >
                <Text type="large" maxLines={1}>
                  {projectName ?? "…"}
                </Text>
              </Button>
            </HStack>
            <Text type="display-3" as="h1">
              What should the agent work on?
            </Text>
            {writing && hint && (
              <Text type="supporting" color="secondary">
                {hint.text}
                {hint.link && (
                  <>
                    {" "}
                    <Link
                      type="supporting"
                      onClick={() => {
                        hint.link?.onFollow();
                        // Once what it put there is.
                        requestAnimationFrame(() =>
                          messageBox.current?.focusEnd(),
                        );
                      }}
                    >
                      {hint.link.label}
                    </Link>
                  </>
                )}
              </Text>
            )}
          </VStack>
          {startsWith && options && (
            <StartsWithRow
              context={startsWith}
              acpAgentLabel={
                options.agent.isExternal ? options.agent.name : null
              }
            />
          )}
        </VStack>
      </VStack>
      <ProjectSheet
        {...sheetProps("project")}
        projects={projects}
        projectId={projectId}
        onChange={onProjectChange}
      />
      {checkouts && (
        <CheckoutSheet
          {...sheetProps("checkout")}
          checkouts={checkouts}
          value={checkout}
          onChange={onCheckoutChange}
          suggestBranch={suggestBranch}
          onManage={onManageCheckouts}
        />
      )}
      {writing && (
        <MessageSheets
          sheet={sheet}
          onSheetChange={onSheetChange}
          options={options}
          onPick={writing.onPick}
          models={writing.models}
          modelsError={writing.modelsError}
          onReloadModels={writing.onReloadModels}
          usage={null}
          quotas={quotas}
          onTakePhoto={writing.onTakePhoto}
          onPickPhotos={writing.onPickPhotos}
          onPickFiles={writing.onPickFiles}
          onMention={() => messageBox.current?.startMention()}
        />
      )}
    </MobileScreen>
  );
}
