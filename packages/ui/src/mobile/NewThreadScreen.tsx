import type { ProjectCheckouts } from "@ai-leash/core/host";
import type { NewThreadProject } from "@ai-leash/core/remote";
import type { StartingContext } from "@ai-leash/core/types";
import { Divider } from "@astryxdesign/core/Divider";
import { Heading } from "@astryxdesign/core/Heading";
import { Link } from "@astryxdesign/core/Link";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import { Folder, MessageSquare } from "lucide-react";
import { useRef } from "react";
import type { HeroHint } from "../composer/NewThreadHero";
import StartsWithRow from "../composer/StartsWithRow";
import { AccessLine } from "./AccessLine";
import { CheckoutSheet } from "./CheckoutSheet";
import { ConnectionBanner } from "./ConnectionBanner";
import { type CheckoutPick, newBranchOf, pickName } from "./checkoutPick";
import type { MobileConnection } from "./computers";
import type { Usage } from "./contextUsage";
import {
  MessageBox,
  type MessageBoxHandle,
  type MessageBoxProps,
} from "./MessageBox";
import { MessageSheets, type MessageSheetsProps } from "./MessageSheets";
import { MobileScreen } from "./MobileScreen";
import { NEW_THREAD_PLACEHOLDER } from "./messageOptions";
import type { NewThreadSheet } from "./newThreadSheets";
import { noticeParts } from "./notices";
import { PhoneRows } from "./PhoneRows";
import type { OnSheetChange } from "./PhoneSheet";
import { ProjectSheet } from "./ProjectSheet";
import { UnderMessageBox } from "./UnderMessageBox";

const styles = stylex.create({
  // What there is sits right over the message box, near the thumb. It scrolls
  // when the keyboard leaves it too little room.
  column: { minHeight: "100%" },
  rest: { flexGrow: 1 },
});

/** Writing its first message: the message box, less what only a thread that's
 * there has. */
export interface NewThreadWriting
  extends Pick<
      MessageBoxProps,
      | "value"
      | "onChange"
      | "maxRows"
      | "onSend"
      | "attachments"
      | "uploads"
      | "onCancelUpload"
      | "onRemoveAttachment"
      | "onMentionQuery"
      | "mentions"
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
  // Why the last thing asked for didn't work.
  error: string | null;
  onDismissError: () => void;
  // It was sent, and the computer hasn't said yet that the thread is there.
  isStarting: boolean;
}

export interface NewThreadScreenProps extends Pick<Usage, "quotas"> {
  connection: MobileConnection;
  // The computer's.
  projects: readonly NewThreadProject[];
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
  // Checks a branch out where the thread is to work, and rejects with why it
  // can't be. `base`: it's a new one, made off that. Left out where that isn't
  // possible.
  onSwitchBranch?: (branch: string, base: string | null) => Promise<void>;
  suggestBranch: () => string;
  // Null until the computer has said.
  startsWith: StartingContext | null;
  hint: HeroHint | null;
  // Null when none can be started from here, with why, once it's known.
  writing: NewThreadWriting | null;
  cannotWrite?: string;
  sheet: NewThreadSheet | null;
  onSheetChange: OnSheetChange<NewThreadSheet>;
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
  onSwitchBranch,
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
  const problem = writing?.error
    ? { text: writing.error, onDismiss: writing.onDismissError }
    : null;
  const close = () => onSheetChange(null, true);
  return (
    <MobileScreen
      title="New thread"
      onBack={onBack}
      padding={0}
      hasFooterDivider={false}
      footer={
        writing ? (
          <VStack gap={1}>
            {isStarting && (
              <Text type="supporting" color="secondary" role="status">
                {checkout.kind === "new" && checkouts
                  ? "Making the worktree and starting the thread…"
                  : "Starting the thread…"}
              </Text>
            )}
            <MessageBox
              ref={messageBox}
              {...writing}
              placeholder={NEW_THREAD_PLACEHOLDER}
              hasAutoFocus
              isSending={isStarting}
              isRunning={false}
              onStop={nothing}
              onOpenOptions={() => onSheetChange("options")}
              onOpenPermission={() => onSheetChange("permission")}
              onAttach={() => onSheetChange("attach")}
              strip={noticeParts(problem, options?.blocked)}
              onOpenStrip={(id) => onSheetChange(id as NewThreadSheet)}
            />
            <UnderMessageBox
              worksIn={
                checkouts && {
                  ...pickName(checkout, checkouts),
                  isNew: checkout.kind === "new",
                  onOpen: () => onSheetChange("checkout"),
                  // One that's only made with the thread has its branch where
                  // it's named.
                  onOpenBranch:
                    checkout.kind === "new"
                      ? () => onSheetChange("worktree")
                      : onSwitchBranch && (() => onSheetChange("branches")),
                  onQuickNew: () =>
                    onCheckoutChange({
                      kind: "new",
                      ...newBranchOf(checkouts, suggestBranch),
                    }),
                }
              }
              isDisabled={isStarting}
            />
          </VStack>
        ) : (
          cannotWrite && (
            <AccessLine
              reason={cannotWrite}
              isOpen={sheet === "access"}
              onOpenChange={(isOpen) =>
                isOpen ? onSheetChange("access") : close()
              }
            />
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
        <PhoneRows
          label="Where it goes"
          rows={[
            {
              id: "project",
              label: `Project: ${projectName ?? "Unknown"}`,
              caption: "Project",
              title: projectName ?? "…",
              icon: projectId === null ? MessageSquare : Folder,
              hasChevron: true,
              isDisabled: !writing || isStarting,
            },
          ]}
          onActivate={() => onSheetChange("project")}
        />
        <Divider />
        <VStack gap={4} padding={4} vAlign="end" xstyle={styles.rest}>
          <VStack gap={2}>
            <Heading level={1} accessibilityLevel={2} textWrap="balance">
              What should the agent work on?
            </Heading>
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
              isFlush
              context={startsWith}
              acpAgentLabel={options.isExternal ? options.agent.name : null}
            />
          )}
        </VStack>
      </VStack>
      <ProjectSheet
        isOpen={sheet === "project"}
        onOpenChange={(isOpen) => {
          if (!isOpen) close();
        }}
        projects={projects}
        projectId={projectId}
        onChange={onProjectChange}
      />
      {checkouts && (
        <CheckoutSheet
          sheet={sheet}
          onSheetChange={onSheetChange}
          checkouts={checkouts}
          value={checkout}
          onChange={onCheckoutChange}
          suggestBranch={suggestBranch}
          onSwitchBranch={onSwitchBranch}
          onManage={onManageCheckouts}
        />
      )}
      {writing && (
        <MessageSheets
          sheet={sheet}
          onSheetChange={onSheetChange}
          problem={problem}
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
          onCommand={(text) => {
            writing.onChange(text);
            // Once it's there.
            requestAnimationFrame(() => messageBox.current?.focusEnd());
          }}
        />
      )}
    </MobileScreen>
  );
}
