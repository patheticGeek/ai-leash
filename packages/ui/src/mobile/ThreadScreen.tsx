import {
  isAnswerable,
  type Lists,
  type RemotePrompt,
} from "@ai-leash/core/remote";
import { insertQuote } from "@ai-leash/core/text";
import {
  isPlanTabRequest,
  shownProposal,
  showsTodoList,
  type ThreadPlans,
  todoProgress,
  todoSummary,
} from "@ai-leash/core/transcript";
import type {
  Attachment,
  BackgroundTerminal,
  ElicitationAnswer,
  QueuedMessage,
  RateLimit,
  SubAgent,
  Thread,
} from "@ai-leash/core/types";
import { runningSummary, subAgentJob } from "@ai-leash/core/workspace";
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
  Hourglass,
  ImageOff,
  ListChecks,
  ListOrdered,
  MessageSquareText,
  MessagesSquare,
  SquareTerminal,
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
import { AttachmentViewer, type LoadImage } from "../thread/AttachmentChips";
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
import { toolsButton } from "./actionsTool";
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
import { noticeParts, PROBLEM_TITLE, type Problem } from "./notices";
import {
  namedThreads,
  type OpenThread,
  openThreadTitle,
  runningUnder,
} from "./openThread";
import type { OnSheetChange } from "./PhoneSheet";
import { PlanSheet } from "./PlanSheet";
import { QueueSheet } from "./QueueSheet";
import { QuoteBar } from "./QuoteBar";
import { queuedText } from "./queuedText";
import { ReplySheet } from "./ReplySheet";
import { type MessageReview, ReviewSheet } from "./ReviewSheet";
import { RunningSheet } from "./RunningSheet";
import { type ThreadActionsProps, ThreadActionsSheets } from "./ThreadActions";
import { ThreadSubtitle } from "./ThreadSubtitle";
import {
  ThreadToolsSheet,
  type ThreadToolsSheetProps,
} from "./ThreadToolsSheet";
import { type ThreadWorktrees, useThreadWorktrees } from "./ThreadWorktrees";
import { TodoSheet } from "./TodoSheet";
import type { ThreadSheet } from "./threadSheets";
import { UnderMessageBox } from "./UnderMessageBox";

const styles = stylex.create({
  fill: { height: "100%" },
  // `QuoteBar` is placed in it.
  transcript: { flexGrow: 1, minHeight: 0, position: "relative" },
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
    Pick<
      ThreadToolsSheetProps,
      "onOpenBoard" | "git" | "diff" | "files" | "actionsTool" | "terminalsTool"
    > {
  connection: MobileConnection;
  // The transcript is as it was then (epoch ms), for while there's no
  // connection. Left out: nothing was kept of it.
  keptAt?: number;
  // Null until the computer has said what it is.
  open: OpenThread | null;
  // Its to-do list, and the plan it proposed.
  plans: ThreadPlans;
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
  // Gets the thread's images from the computer. Left out where that can't:
  // they're only named then.
  loadImage?: LoadImage;
  // All of the computer's, for the ones it names.
  lists: Lists;
  // Those that belong to this one.
  subAgents: readonly SubAgent[];
  sideThreads: readonly Thread[];
  // The background terminals that run under it, its sub-agents' too.
  terminals: readonly BackgroundTerminal[];
  // Left out when this phone may not, all three.
  onStopSubAgent?: (id: string) => void;
  onForgetSubAgentLimit?: (id: string) => void;
  onStopTerminal?: (id: string) => void;
  // Shows what one said. Left out where this phone may not.
  onOpenTerminal?: (id: string) => void;
  // Quotes some of the transcript into a side thread. Left out where there can't
  // be one.
  onQuoteInSideThread?: (text: string) => void;
  // What it waits on the user for, its sub-agents too.
  prompts: readonly RemotePrompt[];
  // What it waits for while the computer keeps its prompts from phones.
  keptPrompt?: Thread["waitingFor"];
  onAnswerPermission: (
    requestId: string,
    isApproved: boolean,
    feedback?: string,
  ) => void;
  // The computer takes feedback on a plan.
  canRejectWithFeedback?: boolean;
  onAnswerQuestion: (requestId: string, answer: ElicitationAnswer) => void;
  // Null for one that can't be written in, with why, once it's known.
  writing: ThreadWriting | null;
  cannotWrite?: string;
  // What can be done to the thread itself.
  actions: ThreadActionsProps;
  // The project's other checkouts, for the thread to move to. Null: it can't
  // from here.
  worktrees: ThreadWorktrees | null;
  sheet: ThreadSheet | null;
  onSheetChange: OnSheetChange<ThreadSheet>;
  // Any other thread. Keep it stable: a new one re-renders the transcript.
  onOpenThread: (id: string) => void;
  // Looks up a terminal the transcript mentions, for its chip to open it
  // (`ThreadSurface.ResolveTabMention`). Keep it stable too.
  ResolveTabMention?: ThreadSurface["ResolveTabMention"];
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

// What the app's own agent stops with after as many steps as it may take.
const STOPPED_SHORT =
  /^Stopped after \d+ agent iterations without finishing\. Send Continue to keep going\.$/;

// One thread on the phone: the desktop's transcript in one column, and under
// it the message box, or whatever the thread waits on the user for. A side
// thread's is the same; a sub-agent's has no message box.
export function ThreadScreen({
  connection,
  keptAt,
  open,
  entries,
  historyLoaded,
  historyError,
  onReloadHistory,
  older,
  plans,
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
  onOpenBoard,
  git,
  worktrees,
  diff,
  files,
  actionsTool,
  terminalsTool,
  canOpenFiles,
  loadImage,
  lists,
  subAgents,
  sideThreads,
  terminals,
  onStopSubAgent,
  onForgetSubAgentLimit,
  onStopTerminal,
  onOpenTerminal,
  onQuoteInSideThread,
  prompts,
  keptPrompt,
  onAnswerPermission,
  canRejectWithFeedback,
  onAnswerQuestion,
  writing,
  cannotWrite,
  actions,
  sheet,
  onSheetChange,
  onOpenThread,
  ResolveTabMention,
  onOpenRelated,
  onBack,
  onRetry,
  onConnect,
}: ThreadScreenProps) {
  const tools = toolsButton(actionsTool);
  const [reply, setReply] = useState<ReplyDetails | null>(null);
  // The images in the viewer, and which of them it's on.
  const [viewed, setViewed] = useState<{
    images: Attachment[];
    index: number;
  } | null>(null);
  const changeSheet = useRef(onSheetChange);
  useEffect(() => {
    changeSheet.current = onSheetChange;
  });
  const currentPlanText = plans.proposal?.text ?? null;
  const surface = useMemo<ThreadSurface>(
    () => ({
      ResolveThread: ResolveNamedThread,
      onOpenThread,
      ResolveTabMention,
      subAgents: subAgents.map((subAgent) => ({
        id: subAgent.id,
        description: subAgent.description,
        status: subAgentJob(subAgent).status,
        shownModel: subAgent.model || undefined,
      })),
      onOpenSubAgent: onOpenRelated,
      checkoutPath: canOpenFiles ? "" : null,
      currentPlanText,
      onOpenPlan: () => changeSheet.current("plan"),
      onOpenReply: (opened) => {
        setReply(opened);
        changeSheet.current("reply");
      },
      loadImage,
      onViewImages: (images, index) => {
        setViewed({ images, index });
        changeSheet.current("image");
      },
    }),
    [
      subAgents,
      onOpenThread,
      ResolveTabMention,
      onOpenRelated,
      canOpenFiles,
      currentPlanText,
      loadImage,
    ],
  );
  const moving = useThreadWorktrees(worktrees, sheet, onSheetChange);
  const worksIn = git?.checkout
    ? {
        ...worktreeName(git.checkout),
        ...moving.worksIn,
        onOpenBranch: git.onSwitch,
      }
    : null;
  const transcript = useRef<HTMLDivElement>(null);
  const messageBox = useRef<MessageBoxHandle>(null);
  const options = writing?.options ?? null;
  const canStart = options !== null && !options.blocked && !isSending;
  const canRetry = canStart && options.canRetry === true;
  const commands = useMemo(() => commandsOf(options), [options]);
  const close = () => onSheetChange(null, true);

  // The thread's errors, one at a time.
  const [failed] = errors;
  const problem: Problem | null = failed
    ? {
        text: failed.message,
        onDismiss: () => onDismissError(failed.id),
        action:
          // Only the app's own agent can also retry.
          writing && canRetry && STOPPED_SHORT.test(failed.message)
            ? {
                label: "Continue",
                onClick: () => writing.onSendChoice("Continue."),
              }
            : undefined,
      }
    : null;
  const limit = open?.kind === "sub-agent" ? null : rateLimit;
  const limitText = useRateLimitText(limit, limitActions !== null);
  const review = writing?.review ?? null;
  const queue = writing?.queue ?? [];
  const hasLimited = subAgents.some((s) => s.limitResetsAt);
  const now = useHostClock(hasLimited ? 60_000 : null);
  const running = runningUnder(subAgents, terminals, now);
  const runningText = runningSummary(running.counts);
  // A sub-agent's thread has none on the desktop either.
  const todo =
    open?.kind !== "sub-agent" && showsTodoList(plans.todo, isSending)
      ? plans.todo
      : null;
  const progress = todo && todoProgress(todo.items);
  const proposal = shownProposal(plans, planRequestIn(prompts, open));
  const agentName = options?.agent.name ?? "This agent";
  const noVisionModel = writing?.noVisionModel ?? null;
  // As the desktop has them: its banners (errors, warnings, what runs), then the
  // drawers of its message box.
  const strip: StripPart<ThreadSheet>[] = [
    ...noticeParts(problem, undefined),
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
    ...noticeParts(null, options?.isLoading ? undefined : options?.blocked),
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
    ...(runningText
      ? [
          {
            id: "running" as const,
            // With nothing at work, only limits are waited out.
            icon:
              running.counts.subAgents > 0
                ? Bot
                : running.counts.commands > 0
                  ? SquareTerminal
                  : Hourglass,
            label: runningText,
          },
        ]
      : []),
    ...(progress
      ? [
          {
            id: "todos" as const,
            icon: ListChecks,
            label: todoSummary(progress),
            detail: progress.current?.text,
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
    ...(queue.length > 0
      ? [
          {
            id: "queue" as const,
            icon: ListOrdered,
            label: `${queue.length} queued`,
            detail: queuedText(queue[0]),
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
    (sheet === "running" && !runningText) ||
    (sheet === "todos" && historyLoaded && !todo) ||
    (sheet === "plan" && historyLoaded && !proposal) ||
    (sheet === "blocked" && options !== null && !options.blocked) ||
    (sheet === "review" && writing !== null && !review) ||
    (sheet === "queue" && writing !== null && queue.length === 0) ||
    (sheet === "reply" && !reply) ||
    (sheet === "image" && !viewed);
  useEffect(() => {
    if (isPointless) changeSheet.current(null, true);
  }, [isPointless]);

  function quote(text: string) {
    if (!writing) return;
    if (messageBox.current) {
      messageBox.current.quote(text);
      return;
    }
    // A request has its place.
    const { value, onChange } = writing;
    onChange(insertQuote(value, value.length, value.length, text).value);
  }

  return (
    <MobileScreen
      title={openThreadTitle(open)}
      subtitle={
        <ThreadSubtitle
          open={open}
          projects={lists.projects}
          running={running.counts}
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
            label={tools.label}
            aria-haspopup="dialog"
            aria-expanded={sheet === "tools"}
            icon={<Icon icon={Wrench} size="lg" color={tools.color} />}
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
          canRejectWithFeedback={canRejectWithFeedback}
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
          keptAt={entries.length > 0 ? keptAt : undefined}
          onRetry={onRetry}
          onConnect={onConnect}
        />
        <VStack ref={transcript} xstyle={styles.transcript}>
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
                          : "Ask about your code, plan a change, or let the agent explore the project with you."
                      }
                    />
                  }
                />
              </TouchPromptsContext>
            </UiSendContext.Provider>
          </NamedThreads>
          {writing && (
            <QuoteBar
              root={transcript}
              onQuote={quote}
              onSideThread={onQuoteInSideThread}
            />
          )}
        </VStack>
      </VStack>
      <ThreadToolsSheet
        isOpen={sheet === "tools"}
        onClose={close}
        onOpenBoard={onOpenBoard}
        git={git}
        diff={diff}
        files={files}
        actionsTool={actionsTool}
        terminalsTool={terminalsTool}
        subAgents={subAgents}
        onOpenPlan={proposal ? () => onSheetChange("plan") : undefined}
        sideThreads={sideThreads}
        onOpenThread={onOpenRelated}
        // With a message box, its options have it.
        usage={writing ? null : usage}
        quotas={writing ? [] : quotas}
      />
      {moving.sheet}
      <ThreadActionsSheets
        {...actions}
        thread={open}
        sheet={sheet}
        onSheetChange={onSheetChange}
      />
      {sheet === "image" && viewed && loadImage && (
        <AttachmentViewer
          {...viewed}
          loadImage={loadImage}
          onIndexChange={(index) => setViewed({ ...viewed, index })}
          onClose={close}
        />
      )}
      {reply && (
        <ReplySheet
          isOpen={sheet === "reply"}
          onClose={close}
          reply={reply}
          onRetry={reply.canRetry && canRetry ? writing?.onRetry : undefined}
        />
      )}
      {runningText && (
        <RunningSheet
          isOpen={sheet === "running"}
          onClose={close}
          title={runningText}
          running={running}
          onOpenThread={onOpenRelated}
          onStopSubAgent={onStopSubAgent}
          onForgetLimit={onForgetSubAgentLimit}
          onStopTerminal={onStopTerminal}
          onOpenTerminal={onOpenTerminal}
        />
      )}
      {todo && (
        <TodoSheet isOpen={sheet === "todos"} onClose={close} todo={todo} />
      )}
      {proposal && (
        <PlanSheet
          isOpen={sheet === "plan"}
          onClose={close}
          proposal={proposal}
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
            title={PROBLEM_TITLE}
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

/** The request to approve the thread's own plan, if that's waiting. */
function planRequestIn(
  prompts: readonly RemotePrompt[],
  open: OpenThread | null,
) {
  const isSideThread =
    open?.kind === "thread" && open.thread.mainThreadId !== undefined;
  for (const prompt of prompts) {
    if (
      prompt.kind === "permission" &&
      isPlanTabRequest(prompt.request, isSideThread)
    ) {
      return prompt.request;
    }
  }
  return null;
}

// In the message box's place (`children`): what the agent waits for, a
// permission first, as on the desktop.
function Waiting({
  prompts,
  keptPrompt,
  onAnswerPermission,
  canRejectWithFeedback,
  onAnswerQuestion,
  strip,
  children,
}: Pick<
  ThreadScreenProps,
  | "prompts"
  | "keptPrompt"
  | "onAnswerPermission"
  | "canRejectWithFeedback"
  | "onAnswerQuestion"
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
              canRejectWithFeedback={canRejectWithFeedback}
              onRespond={(isApproved, id, ...feedback) =>
                onAnswerPermission(id, isApproved, ...feedback)
              }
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
