import {
  isAnswerable,
  type Lists,
  type RemotePrompt,
} from "@ai-leash/core/remote";
import { formatClockTime } from "@ai-leash/core/text";
import type {
  Agent,
  ElicitationAnswer,
  RateLimit,
  SubAgent,
  Thread,
  ThreadPick,
} from "@ai-leash/core/types";
import { runningSummary, subAgentJob } from "@ai-leash/core/workspace";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import { Bot, MessagesSquare, Wrench } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useRef,
} from "react";
import type { ContextUsageProps } from "../composer/ContextUsage";
import { UiSendContext } from "../primitives";
import ElicitationPrompt from "../thread/ElicitationPrompt";
import PermissionPrompt from "../thread/PermissionPrompt";
import { TouchPromptsContext } from "../thread/promptContext";
import ThreadTranscript, {
  type ThreadTranscriptProps,
} from "../thread/ThreadTranscript";
import type { ErrorNotice } from "../thread/TranscriptNotices";
import {
  type ResolveThreadProps,
  resolveFrom,
  type StaticThread,
  type ThreadSurface,
} from "../thread/threadSurface";
import { AttachSheet } from "./AttachSheet";
import { ConnectionBanner } from "./ConnectionBanner";
import type { MobileConnection } from "./computers";
import {
  MessageBox,
  type MessageBoxHandle,
  type MessageBoxProps,
} from "./MessageBox";
import { MessageOptionsSheet } from "./MessageOptionsSheet";
import { MobileScreen } from "./MobileScreen";
import { ModelsSheet } from "./ModelsSheet";
import { commandsOf } from "./messageOptions";
import { namedThreads, type OpenThread, openThreadTitle } from "./openThread";
import {
  QueuedMessageSheet,
  type QueuedMessageSheetProps,
} from "./QueuedMessageSheet";
import { ThreadToolsSheet } from "./ThreadToolsSheet";

const styles = stylex.create({
  fill: { height: "100%" },
  transcript: { flexGrow: 1, minHeight: 0 },
  // A long request scrolls in its own place, and leaves some of the
  // transcript it's about in view.
  dock: { maxHeight: "65dvh", overflowY: "auto" },
});

/** What's open over a thread. One at a time, each its own step back. */
export type ThreadSheet =
  | "tools"
  | "attach"
  | "options"
  // Opened from the options.
  | "models"
  | `queued-${number}`;

/** Writing in the thread: its message box and that box's sheets. */
export interface ThreadWriting
  extends Omit<
      MessageBoxProps,
      "isRunning" | "onOpenOptions" | "onAttach" | "onOpenQueued" | "ref"
    >,
    Pick<QueuedMessageSheetProps, "onEdit" | "onMove"> {
  onPick: (pick: ThreadPick) => void;
  // As `ModelsSheet` has them.
  models: readonly Agent[] | null;
  modelsError: string | null;
  onReloadModels: () => void;
  usage: ContextUsageProps | null;
  onPickPhotos: () => void;
  onPickFiles: () => void;
  // One of the answers an agent offers as buttons.
  onSendChoice: (message: string) => void;
  // The last message once more.
  onRetry: () => void;
}

export interface ThreadScreenProps
  extends Required<
    Pick<
      ThreadTranscriptProps,
      "entries" | "historyLoaded" | "historyError" | "onReloadHistory" | "older"
    >
  > {
  connection: MobileConnection;
  // Null until the computer has said what it is.
  open: OpenThread | null;
  // The user waits for what they sent: it's on its way, or its turn runs.
  isSending: boolean;
  // When its turn began, in epoch ms; null while none runs.
  runningSince: number | null;
  // What went wrong and isn't over.
  errors: readonly ErrorNotice[];
  onDismissError: (id: string) => void;
  rateLimit: RateLimit | null;
  // All of the computer's, for the ones it names.
  lists: Lists;
  // Those that belong to this one.
  subAgents: readonly SubAgent[];
  sideThreads: readonly Thread[];
  // What it waits on the user for, its sub-agents too.
  prompts: readonly RemotePrompt[];
  // What it waits for while the computer keeps its prompts from phones.
  keptPrompt?: Thread["waitingFor"];
  onAnswerPermission: (requestId: string, isApproved: boolean) => void;
  onAnswerQuestion: (requestId: string, answer: ElicitationAnswer) => void;
  // Null for one that can't be written in, with why, once it's known.
  writing: ThreadWriting | null;
  cannotWrite?: string;
  sheet: ThreadSheet | null;
  // Null closes the one that's open.
  onSheetChange: (sheet: ThreadSheet | null) => void;
  // Any other thread. Keep it stable: a new one re-renders the transcript.
  onOpenThread: (id: string) => void;
  // One of `subAgents` or `sideThreads`, or a sub-agent of the transcript's.
  onOpenRelated: (id: string) => void;
  onBack: () => void;
  onRetry: () => void;
  // Once it's offline.
  onConnect: () => void;
}

// The threads the transcript can name change while a turn runs: read from
// here, only what names one renders again.
const NamedThreads = createContext<readonly StaticThread[]>([]);

function ResolveNamedThread({ target, children }: ResolveThreadProps) {
  return children(resolveFrom(useContext(NamedThreads), target));
}

// One thread on the phone: the desktop's transcript in one column, and under
// it the message box, or whatever the thread waits on the user for. A side
// thread's is the same; a sub-agent's has no message box.
export function ThreadScreen({
  connection,
  open,
  entries,
  historyLoaded,
  historyError,
  onReloadHistory,
  older,
  isSending,
  runningSince,
  errors,
  onDismissError,
  rateLimit,
  lists,
  subAgents,
  sideThreads,
  prompts,
  keptPrompt,
  onAnswerPermission,
  onAnswerQuestion,
  writing,
  cannotWrite,
  sheet,
  onSheetChange,
  onOpenThread,
  onOpenRelated,
  onBack,
  onRetry,
  onConnect,
}: ThreadScreenProps) {
  const surface = useMemo<ThreadSurface>(
    () => ({
      ResolveThread: ResolveNamedThread,
      onOpenThread,
      subAgents: subAgents.map((subAgent) => ({
        id: subAgent.id,
        description: subAgent.description,
        status: subAgentJob(subAgent).status,
      })),
      onOpenSubAgent: onOpenRelated,
      checkoutPath: null,
      currentPlanText: null,
    }),
    [subAgents, onOpenThread, onOpenRelated],
  );
  const running = subAgents.filter((s) => s.state === "running").length;
  const messageBox = useRef<MessageBoxHandle>(null);
  const options = writing?.options ?? null;
  const canStart = options !== null && !options.blocked && !isSending;
  const commands = useMemo(() => commandsOf(options), [options]);
  const isToolsOpen = sheet === "tools";
  const openTools = () => onSheetChange("tools");
  const sheetProps = (name: ThreadSheet) => ({
    isOpen: sheet === name,
    onOpenChange: (isOpen: boolean) => {
      if (!isOpen && sheet === name) onSheetChange(null);
    },
  });
  return (
    <MobileScreen
      {...openThreadTitle(open, lists.projects)}
      onBack={onBack}
      padding={0}
      isScrollable={false}
      end={
        <IconButton
          variant="ghost"
          size="lg"
          label="Tools"
          aria-haspopup="dialog"
          aria-expanded={isToolsOpen}
          icon={<Wrench size={20} />}
          onClick={openTools}
        />
      }
      footer={
        <VStack gap={2} xstyle={styles.dock}>
          {errors.map(({ id, message }) => (
            <Banner
              key={id}
              status="error"
              collapsible={false}
              isDismissable
              dismissLabel="Dismiss"
              onDismiss={() => onDismissError(id)}
              title="Error"
              description={message}
            />
          ))}
          {rateLimit && <RateLimitNotice rateLimit={rateLimit} />}
          {running > 0 && (
            <Button
              variant="ghost"
              icon={<Icon icon={Bot} size="sm" />}
              label={runningSummary({
                subAgents: running,
                commands: 0,
                limited: 0,
              })}
              aria-haspopup="dialog"
              onClick={openTools}
            />
          )}
          <Waiting
            prompts={prompts}
            keptPrompt={keptPrompt}
            onAnswerPermission={onAnswerPermission}
            onAnswerQuestion={onAnswerQuestion}
          >
            {writing ? (
              <MessageBox
                ref={messageBox}
                {...writing}
                isRunning={isSending}
                onOpenOptions={() => onSheetChange("options")}
                onAttach={() => onSheetChange("attach")}
                onOpenQueued={(id) => onSheetChange(`queued-${id}`)}
              />
            ) : (
              cannotWrite && (
                <Text type="supporting" color="secondary" justify="center">
                  {cannotWrite}
                </Text>
              )
            )}
          </Waiting>
        </VStack>
      }
    >
      <VStack xstyle={styles.fill}>
        <ConnectionBanner
          connection={connection}
          onRetry={onRetry}
          onConnect={onConnect}
        />
        <VStack xstyle={styles.transcript}>
          <NamedThreads
            value={namedThreads(
              lists,
              subAgents,
              open?.kind === "thread" ? open.thread.projectId : undefined,
            )}
          >
            <UiSendContext.Provider
              value={canStart && writing ? writing.onSendChoice : null}
            >
              <ThreadTranscript
                entries={entries}
                historyLoaded={historyLoaded}
                historyError={historyError}
                onReloadHistory={onReloadHistory}
                older={older}
                sending={isSending}
                replyStartedAt={isSending ? runningSince : null}
                allowRetry={canStart && options.canRetry === true}
                onRetry={writing?.onRetry}
                commands={commands}
                width="full"
                surface={surface}
                emptyState={
                  <EmptyState
                    icon={
                      <Icon icon={MessagesSquare} size="lg" color="secondary" />
                    }
                    title="No messages yet"
                    description="What's said in this thread shows up here."
                  />
                }
              />
            </UiSendContext.Provider>
          </NamedThreads>
        </VStack>
      </VStack>
      <ThreadToolsSheet
        {...sheetProps("tools")}
        subAgents={subAgents}
        sideThreads={sideThreads}
        onOpenThread={onOpenRelated}
      />
      {writing && (
        <AttachSheet
          {...sheetProps("attach")}
          noImages={
            options?.refusesImages
              ? `${options.agent.name} doesn't accept images.`
              : undefined
          }
          onPickPhotos={writing.onPickPhotos}
          onPickFiles={writing.onPickFiles}
          onMention={() => {
            onSheetChange(null);
            messageBox.current?.startMention();
          }}
        />
      )}
      {writing && options && (
        <>
          <MessageOptionsSheet
            {...sheetProps("options")}
            options={options}
            onPick={writing.onPick}
            onOpenModels={() => onSheetChange("models")}
            usage={writing.usage}
          />
          <ModelsSheet
            {...sheetProps("models")}
            agents={writing.models}
            error={writing.modelsError}
            onReload={writing.onReloadModels}
            picked={options}
            onPick={(pick) => {
              writing.onPick(pick);
              onSheetChange(null);
            }}
          />
        </>
      )}
      {writing && (
        <QueuedMessageSheet
          messageId={
            sheet?.startsWith("queued-") ? Number(sheet.slice(7)) : null
          }
          queue={writing.queue}
          onOpenChange={(isOpen) => {
            if (!isOpen) onSheetChange(null);
          }}
          onEdit={(id, text) => {
            writing.onEdit(id, text);
            onSheetChange(null);
          }}
          onMove={writing.onMove}
          onSendNow={(id) => {
            writing.onSendQueuedNow(id);
            onSheetChange(null);
          }}
          onRemove={(id) => {
            writing.onRemoveQueued(id);
            onSheetChange(null);
          }}
        />
      )}
    </MobileScreen>
  );
}

function RateLimitNotice({ rateLimit }: { rateLimit: RateLimit }) {
  const at = formatClockTime(rateLimit.resetsAt * 1000);
  return (
    <Banner
      status="warning"
      collapsible={false}
      title="Usage limit reached"
      description={
        rateLimit.isAutoResuming
          ? `Resets at ${at}. This turn picks up automatically then.`
          : `Resets at ${at}. Resume this turn on your computer.`
      }
    />
  );
}

// In the message box's place (`children`): what the agent waits for, a
// permission first, as on the desktop.
function Waiting({
  prompts,
  keptPrompt,
  onAnswerPermission,
  onAnswerQuestion,
  children,
}: Pick<
  ThreadScreenProps,
  "prompts" | "keptPrompt" | "onAnswerPermission" | "onAnswerQuestion"
> & {
  children: ReactNode;
}) {
  const answerable = prompts.filter(isAnswerable);
  const permissions = answerable.flatMap((p) =>
    p.kind === "permission" ? [p.request] : [],
  );
  const questions = answerable.flatMap((p) =>
    p.kind === "question" ? [p.request] : [],
  );
  if (permissions.length > 0) {
    return (
      <TouchPromptsContext value={true}>
        <PermissionPrompt
          requests={permissions}
          onRespond={(isApproved, id) => onAnswerPermission(id, isApproved)}
        />
      </TouchPromptsContext>
    );
  }
  if (questions.length > 0) {
    return (
      <TouchPromptsContext value={true}>
        <ElicitationPrompt
          requests={questions}
          onRespond={(answer, id) => onAnswerQuestion(id, answer)}
        />
      </TouchPromptsContext>
    );
  }
  // Something this app can't show, or that the computer keeps to itself.
  if (prompts.length > 0 || keptPrompt) {
    const isTooNew = prompts.length > 0 || keptPrompt === "unknown";
    return (
      <Banner
        status="warning"
        collapsible={false}
        title="Answer this on your computer"
        description={
          isTooNew
            ? "This app is too old to show it."
            : "Its settings keep questions and permission requests off phones."
        }
      />
    );
  }
  return children;
}
