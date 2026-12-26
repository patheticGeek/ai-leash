import {
  isAnswerable,
  type Lists,
  type RemotePrompt,
} from "@ai-leash/core/remote";
import type {
  ElicitationAnswer,
  QueuedMessage,
  RateLimit,
  SubAgent,
  Thread,
} from "@ai-leash/core/types";
import { subAgentJob } from "@ai-leash/core/workspace";
import { Banner } from "@astryxdesign/core/Banner";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { VStack } from "@astryxdesign/core/Stack";
import * as stylex from "@stylexjs/stylex";
import {
  Bot,
  CircleAlert,
  EllipsisVertical,
  History,
  ImageOff,
  ListPlus,
  MessageSquareText,
  MessagesSquare,
  Timer,
  Wrench,
} from "lucide-react";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { UiSendContext } from "../primitives";
import ElicitationPrompt from "../thread/ElicitationPrompt";
import PermissionPrompt from "../thread/PermissionPrompt";
import { TouchPromptsContext } from "../thread/promptContext";
import type { RateLimitActions } from "../thread/RateLimitBanner";
import ThreadTranscript, {
  type ThreadTranscriptProps,
} from "../thread/ThreadTranscript";
import type { ErrorNotice } from "../thread/TranscriptNotices";
import {
  type ReplyDetails,
  type ResolveThreadProps,
  resolveFrom,
  type StaticThread,
  type ThreadSurface,
} from "../thread/threadSurface";
import { useHostClock } from "../thread/useHostClock";
import { useRateLimitText } from "../thread/useRateLimitText";
import { AccessLine } from "./AccessLine";
import { ConnectionBanner } from "./ConnectionBanner";
import { worktreeName } from "./checkoutPick";
import type { MobileConnection } from "./computers";
import type { Usage } from "./contextUsage";
import { countComments } from "./countComments";
import { LimitSheet } from "./LimitSheet";
import {
  MessageBox,
  type MessageBoxHandle,
  type MessageBoxProps,
} from "./MessageBox";
import { MessageSheets, type MessageSheetsProps } from "./MessageSheets";
import { MessageStrip, type StripPart } from "./MessageStrip";
import { MobileScreen } from "./MobileScreen";
import { commandsOf } from "./messageOptions";
import { NoticeSheet } from "./NoticeSheet";
import { noticeParts, type Problem } from "./notices";
import {
  limitedSummary,
  namedThreads,
  type OpenThread,
  openThreadTitle,
  subAgentCounts,
} from "./openThread";
import type { OnSheetChange } from "./PhoneSheet";
import { QueueSheet } from "./QueueSheet";
import { queuedText } from "./queuedText";
import { ReplySheet } from "./ReplySheet";
import { type MessageReview, ReviewSheet } from "./ReviewSheet";
import { type ThreadActionsProps, ThreadActionsSheets } from "./ThreadActions";
import { ThreadSubtitle } from "./ThreadSubtitle";
import {
  ThreadToolsSheet,
  type ThreadToolsSheetProps,
} from "./ThreadToolsSheet";
import type { ThreadSheet } from "./threadSheets";
import { UnderMessageBox } from "./UnderMessageBox";

const styles = stylex.create({
  fill: { height: "100%" },
  transcript: { flexGrow: 1, minHeight: 0 },
  // A long request scrolls in its own place, and leaves some of the
  // transcript it's about in view.
  dock: { maxHeight: "65dvh", overflowY: "auto" },
});

/** Writing in the thread: its message box and that box's sheets. */
export interface ThreadWriting
  extends Omit<
      MessageBoxProps,
      | "isRunning"
      | "onOpenOptions"
      | "onOpenPermission"
      | "onAttach"
      | "strip"
      | "onOpenStrip"
      | "ref"
    >,
    Omit<
      MessageSheetsProps,
      | "sheet"
      | "onSheetChange"
      | "problem"
      | "options"
      | "onMention"
      | "onCommand"
      | "onCompact"
      | "usage"
      | "quotas"
    > {
  // What waits for the turn to end.
  queue: readonly QueuedMessage[];
  onSendQueuedNow: (id: number) => void;
  onRemoveQueued: (id: number) => void;
  onEdit: (id: number, text: string) => void;
  onMove: (id: number, index: number) => void;
  // Null with no comments left.
  review?: MessageReview | null;
  // One of the answers an agent offers as buttons.
  onSendChoice: (message: string) => void;
  // The last message once more.
  onRetry: () => void;
  // The model picked can't see the images attached. Null: it can, or nobody
  // knows.
  noVisionModel: string | null;
  // After `ThreadScreenProps.sessionLost`.
  onNewSession: () => void;
}

export interface ThreadScreenProps
  extends Required<
      Pick<
        ThreadTranscriptProps,
        | "entries"
        | "historyLoaded"
        | "historyError"
        | "onReloadHistory"
        | "older"
      >
    >,
    Pick<Usage, "usage" | "quotas">,
    Pick<ThreadToolsSheetProps, "git" | "diff" | "files"> {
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
  // Its agent couldn't take up its session again, and why.
  sessionLost: string | null;
  // Its agent can't see what was said before it connected. Hidden once
  // dismissed.
  isHistoryHidden: boolean;
  onDismissHistory: () => void;
  // The usage limit its turn stopped at. A sub-agent's isn't the user's to deal
  // with here: its thread has it go on.
  rateLimit: RateLimit | null;
  // Null when nothing can be done about it from here, with why, unless
  // `cannotWrite` says it.
  limitActions: RateLimitActions | null;
  cannotResume?: string;
  // Those it mentions open, through the host's `openPath`.
  canOpenFiles: boolean;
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
  // What can be done to the thread itself.
  actions: ThreadActionsProps;
  sheet: ThreadSheet | null;
  onSheetChange: OnSheetChange<ThreadSheet>;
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
  sessionLost,
  isHistoryHidden,
  onDismissHistory,
  rateLimit,
  limitActions,
  cannotResume,
  usage,
  quotas,
  git,
  diff,
  files,
  canOpenFiles,
  lists,
  subAgents,
  sideThreads,
  prompts,
  keptPrompt,
  onAnswerPermission,
  onAnswerQuestion,
  writing,
  cannotWrite,
  actions,
  sheet,
  onSheetChange,
  onOpenThread,
  onOpenRelated,
  onBack,
  onRetry,
  onConnect,
}: ThreadScreenProps) {
  const [reply, setReply] = useState<ReplyDetails | null>(null);
  const changeSheet = useRef(onSheetChange);
  useEffect(() => {
    changeSheet.current = onSheetChange;
  });
  const surface = useMemo<ThreadSurface>(
    () => ({
      ResolveThread: ResolveNamedThread,
      onOpenThread,
      subAgents: subAgents.map((subAgent) => ({
        id: subAgent.id,
        description: subAgent.description,
        status: subAgentJob(subAgent).status,
        shownModel: subAgent.model || undefined,
      })),
      onOpenSubAgent: onOpenRelated,
      checkoutPath: canOpenFiles ? "" : null,
      currentPlanText: null,
      onOpenReply: (opened) => {
        setReply(opened);
        changeSheet.current("reply");
      },
    }),
    [subAgents, onOpenThread, onOpenRelated, canOpenFiles],
  );
  const worksIn = git?.checkout
    ? { ...worktreeName(git.checkout), onOpenBranch: git.onSwitch }
    : null;
  const messageBox = useRef<MessageBoxHandle>(null);
  const options = writing?.options ?? null;
  const canStart = options !== null && !options.blocked && !isSending;
  const canRetry = canStart && options.canRetry === true;
  const commands = useMemo(() => commandsOf(options), [options]);
  const close = () => onSheetChange(null, true);

  // The thread's errors, one at a time.
  const [failed] = errors;
  const problem: Problem | null = failed
    ? { text: failed.message, onDismiss: () => onDismissError(failed.id) }
    : null;
  const limit = open?.kind === "sub-agent" ? null : rateLimit;
  const limitText = useRateLimitText(limit, limitActions !== null);
  const review = writing?.review ?? null;
  const queue = writing?.queue ?? [];
  const hasLimited = subAgents.some((s) => s.limitResetsAt);
  const now = useHostClock(hasLimited ? 60_000 : null);
  const limited = limitedSummary(subAgentCounts(subAgents, now));
  const agentName = options?.agent.name ?? "This agent";
  const noVisionModel = writing?.noVisionModel ?? null;
  // As the desktop's banners have them: errors, then warnings.
  const strip: StripPart<ThreadSheet>[] = [
    ...(sessionLost
      ? [
          {
            id: "session" as const,
            icon: CircleAlert,
            iconColor: "error" as const,
            label: "Couldn't restore the agent session",
          },
        ]
      : []),
    ...noticeParts(problem, options?.isLoading ? undefined : options?.blocked),
    ...(isHistoryHidden
      ? [
          {
            id: "history" as const,
            icon: History,
            iconColor: "warning" as const,
            label: "Earlier history not shared",
          },
        ]
      : []),
    ...(noVisionModel
      ? [
          {
            id: "vision" as const,
            icon: ImageOff,
            iconColor: "warning" as const,
            label: "This model can't see images",
            detail: noVisionModel,
          },
        ]
      : []),
    ...(limit
      ? [
          {
            id: "limit" as const,
            icon: Timer,
            iconColor: "warning" as const,
            label: limitText.title,
          },
        ]
      : []),
    ...(limited
      ? [
          {
            id: "tools" as const,
            icon: Bot,
            iconColor: "warning" as const,
            label: limited,
          },
        ]
      : []),
    ...(queue.length > 0
      ? [
          {
            id: "queue" as const,
            icon: ListPlus,
            label: `${queue.length} queued`,
            detail: queuedText(queue[0]),
          },
        ]
      : []),
    ...(review
      ? [
          {
            id: "review" as const,
            icon: MessageSquareText,
            label: countComments(review.comments.length),
            detail: "Review",
          },
        ]
      : []),
  ];

  // What a sheet was about can go while it's open: it's done then.
  const isPointless =
    (sheet === "error" && !problem) ||
    (sheet === "session" && !sessionLost) ||
    (sheet === "history" && !isHistoryHidden) ||
    (sheet === "vision" && writing !== null && !noVisionModel) ||
    (sheet === "limit" && !limit) ||
    (sheet === "blocked" && options !== null && !options.blocked) ||
    (sheet === "review" && writing !== null && !review) ||
    (sheet === "queue" && writing !== null && queue.length === 0) ||
    (sheet === "reply" && !reply);
  useEffect(() => {
    if (isPointless) changeSheet.current(null, true);
  }, [isPointless]);

  return (
    <MobileScreen
      title={openThreadTitle(open)}
      subtitle={
        <ThreadSubtitle
          open={open}
          projects={lists.projects}
          subAgents={subAgents}
          prompts={prompts}
        />
      }
      onBack={onBack}
      padding={0}
      isScrollable={false}
      end={
        <>
          <IconButton
            variant="ghost"
            size="lg"
            label="Tools"
            aria-haspopup="dialog"
            aria-expanded={sheet === "tools"}
            icon={<Icon icon={Wrench} size="lg" />}
            onClick={() => onSheetChange("tools")}
          />
          <IconButton
            variant="ghost"
            size="lg"
            label="Thread options"
            aria-haspopup="dialog"
            aria-expanded={sheet === "menu"}
            isDisabled={open === null}
            icon={<Icon icon={EllipsisVertical} size="lg" />}
            onClick={() => onSheetChange("menu")}
          />
        </>
      }
      hasFooterDivider={false}
      footer={
        <Waiting
          prompts={prompts}
          keptPrompt={keptPrompt}
          onAnswerPermission={onAnswerPermission}
          onAnswerQuestion={onAnswerQuestion}
          strip={<MessageStrip parts={strip} onOpen={onSheetChange} />}
        >
          {writing ? (
            <VStack gap={1}>
              <MessageBox
                ref={messageBox}
                {...writing}
                isRunning={isSending}
                onOpenOptions={() => onSheetChange("options")}
                onOpenPermission={() => onSheetChange("permission")}
                onAttach={() => onSheetChange("attach")}
                strip={strip}
                onOpenStrip={(id) => onSheetChange(id as ThreadSheet)}
              />
              <UnderMessageBox worksIn={worksIn} />
            </VStack>
          ) : (
            (cannotWrite || strip.length > 0 || worksIn) && (
              <VStack>
                <MessageStrip parts={strip} onOpen={onSheetChange} />
                {cannotWrite && (
                  <AccessLine
                    reason={cannotWrite}
                    isOpen={sheet === "access"}
                    onOpenChange={(isOpen) =>
                      isOpen ? onSheetChange("access") : close()
                    }
                  />
                )}
                <UnderMessageBox worksIn={worksIn} />
              </VStack>
            )
          )}
        </Waiting>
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
              <TouchPromptsContext value={true}>
                <ThreadTranscript
                  entries={entries}
                  historyLoaded={historyLoaded}
                  historyError={historyError}
                  onReloadHistory={onReloadHistory}
                  older={older}
                  sending={isSending}
                  replyStartedAt={isSending ? runningSince : null}
                  allowRetry={canRetry}
                  onRetry={writing?.onRetry}
                  commands={commands}
                  width="full"
                  surface={surface}
                  emptyState={
                    <EmptyState
                      icon={
                        <Icon
                          icon={MessagesSquare}
                          size="lg"
                          color="secondary"
                        />
                      }
                      title="No messages yet"
                      description={
                        open?.kind === "thread" &&
                        open.thread.mainThreadId !== undefined
                          ? "Ask a quick side question. It reads its main thread only when it needs to, and nothing here reaches it."
                          : "What's said in this thread shows up here."
                      }
                    />
                  }
                />
              </TouchPromptsContext>
            </UiSendContext.Provider>
          </NamedThreads>
        </VStack>
      </VStack>
      <ThreadToolsSheet
        isOpen={sheet === "tools"}
        onClose={close}
        git={git}
        diff={diff}
        files={files}
        subAgents={subAgents}
        sideThreads={sideThreads}
        onOpenThread={onOpenRelated}
        // With a message box, its options have it.
        usage={writing ? null : usage}
        quotas={writing ? [] : quotas}
      />
      <ThreadActionsSheets
        {...actions}
        thread={open}
        sheet={sheet}
        onSheetChange={onSheetChange}
      />
      {reply && (
        <ReplySheet
          isOpen={sheet === "reply"}
          onClose={close}
          reply={reply}
          onRetry={reply.canRetry && canRetry ? writing?.onRetry : undefined}
        />
      )}
      {limit && (
        <LimitSheet
          isOpen={sheet === "limit"}
          onClose={close}
          {...limitText}
          rateLimit={limit}
          actions={limitActions}
          cannotResume={cannotResume}
        />
      )}
      {writing ? (
        <>
          <MessageSheets
            sheet={sheet}
            onSheetChange={onSheetChange}
            problem={problem}
            options={options}
            onPick={writing.onPick}
            models={writing.models}
            modelsError={writing.modelsError}
            onReloadModels={writing.onReloadModels}
            usage={usage}
            quotas={quotas}
            onCompact={
              options?.canCompact && !isSending ? actions.onCompact : undefined
            }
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
          <QueueSheet
            sheet={sheet}
            onSheetChange={onSheetChange}
            queue={queue}
            onEdit={writing.onEdit}
            onMove={writing.onMove}
            onSendNow={writing.onSendQueuedNow}
            onRemove={writing.onRemoveQueued}
          />
          {review && (
            <ReviewSheet
              isOpen={sheet === "review"}
              onClose={close}
              review={review}
              isRunning={isSending}
              cannotSend={!!options?.blocked}
            />
          )}
        </>
      ) : (
        problem && (
          <NoticeSheet
            isOpen={sheet === "error"}
            onClose={close}
            title="That didn't work"
            text={problem.text}
            onDismiss={problem.onDismiss}
          />
        )
      )}
      {sessionLost && (
        <NoticeSheet
          isOpen={sheet === "session"}
          onClose={close}
          title="Couldn't restore the agent session"
          text={`${sessionLost}. This agent no longer remembers this thread.`}
          action={
            writing
              ? {
                  label: "Start a new agent session",
                  onClick: writing.onNewSession,
                }
              : undefined
          }
        />
      )}
      {isHistoryHidden && (
        <NoticeSheet
          isOpen={sheet === "history"}
          onClose={close}
          title="Earlier history not shared"
          text={`${agentName} doesn't support resuming a previous session, so this thread's earlier history won't be visible to it.`}
          onDismiss={onDismissHistory}
        />
      )}
      {noVisionModel && (
        <NoticeSheet
          isOpen={sheet === "vision"}
          onClose={close}
          title="This model can't see images"
          text={`${noVisionModel} doesn't accept images, so attached images go to it as file paths only. Pick a vision model to have it look at them.`}
        />
      )}
    </MobileScreen>
  );
}

// In the message box's place (`children`): what the agent waits for, a
// permission first, as on the desktop.
function Waiting({
  prompts,
  keptPrompt,
  onAnswerPermission,
  onAnswerQuestion,
  strip,
  children,
}: Pick<
  ThreadScreenProps,
  "prompts" | "keptPrompt" | "onAnswerPermission" | "onAnswerQuestion"
> & {
  // What else waits, over a request.
  strip: ReactNode;
  children: ReactNode;
}) {
  const answerable = prompts.filter(isAnswerable);
  const permissions = answerable.flatMap((p) =>
    p.kind === "permission" ? [p.request] : [],
  );
  const questions = answerable.flatMap((p) =>
    p.kind === "question" ? [p.request] : [],
  );
  if (permissions.length + questions.length > 0) {
    return (
      <VStack gap={2} xstyle={styles.dock}>
        {strip}
        <TouchPromptsContext value={true}>
          {permissions.length > 0 ? (
            <PermissionPrompt
              requests={permissions}
              onRespond={(isApproved, id) => onAnswerPermission(id, isApproved)}
            />
          ) : (
            <ElicitationPrompt
              requests={questions}
              onRespond={(answer, id) => onAnswerQuestion(id, answer)}
            />
          )}
        </TouchPromptsContext>
      </VStack>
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
