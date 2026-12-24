import {
  isAnswerable,
  type RemotePrompt,
  type RemoteSideThread,
  type RemoteSubAgent,
  type RemoteThread,
} from "@ai-leash/core/remote";
import { formatClockTime } from "@ai-leash/core/text";
import type { ElicitationAnswer, RateLimitResume } from "@ai-leash/core/types";
import { runningSummary } from "@ai-leash/core/workspace";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import { Bot, MessagesSquare, Wrench } from "lucide-react";
import { createContext, useContext, useMemo } from "react";
import ElicitationPrompt from "../thread/ElicitationPrompt";
import PermissionPrompt from "../thread/PermissionPrompt";
import { TouchPromptsContext } from "../thread/promptContext";
import ThreadTranscript, {
  type ThreadTranscriptProps,
} from "../thread/ThreadTranscript";
import {
  type ResolveThreadProps,
  resolveFrom,
  type StaticThread,
  type ThreadSurface,
} from "../thread/threadSurface";
import { ConnectionBanner } from "./ConnectionBanner";
import type { MobileConnection } from "./computers";
import { MobileScreen } from "./MobileScreen";
import {
  isRunning,
  namedThreads,
  type OpenThread,
  openThreadTitle,
  runningSince,
} from "./openThread";
import { ThreadToolsSheet } from "./ThreadToolsSheet";

const styles = stylex.create({
  fill: { height: "100%" },
  transcript: { flexGrow: 1, minHeight: 0 },
  // A long request scrolls in its own place, and leaves some of the
  // transcript it's about in view.
  dock: { maxHeight: "65dvh", overflowY: "auto" },
});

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
  // Why its last turn ended early.
  error: string | null;
  rateLimit: RateLimitResume | null;
  // The computer's, for the ones it names.
  threads: readonly RemoteThread[];
  // Those that belong to this one.
  subAgents: readonly RemoteSubAgent[];
  sideThreads: readonly RemoteSideThread[];
  // What it waits on the user for, its sub-agents too.
  prompts: readonly RemotePrompt[];
  onAnswerPermission: (requestId: string, isApproved: boolean) => void;
  onAnswerQuestion: (requestId: string, answer: ElicitationAnswer) => void;
  isToolsOpen: boolean;
  onToolsOpenChange: (isOpen: boolean) => void;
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

const SUB_AGENT_STATUS = {
  running: "running",
  finished: "done",
  failed: "error",
} as const;

// One thread on the phone: the desktop's transcript in one column, and under
// it whatever the thread waits on the user for. A sub-agent's and a side
// thread's are the same.
export function ThreadScreen({
  connection,
  open,
  entries,
  historyLoaded,
  historyError,
  onReloadHistory,
  older,
  error,
  rateLimit,
  threads,
  subAgents,
  sideThreads,
  prompts,
  onAnswerPermission,
  onAnswerQuestion,
  isToolsOpen,
  onToolsOpenChange,
  onOpenThread,
  onOpenRelated,
  onBack,
  onRetry,
  onConnect,
}: ThreadScreenProps) {
  const thread = open?.kind === "thread" ? open.thread : null;
  const surface = useMemo<ThreadSurface>(
    () => ({
      ResolveThread: ResolveNamedThread,
      onOpenThread,
      subAgents: subAgents.map(({ id, description, state }) => ({
        id,
        description,
        status: SUB_AGENT_STATUS[state],
      })),
      onOpenSubAgent: onOpenRelated,
      checkoutPath: null,
      currentPlanText: null,
    }),
    [subAgents, onOpenThread, onOpenRelated],
  );
  const running = subAgents.filter((s) => s.state === "running").length;
  const isSending = isRunning(open);
  return (
    <MobileScreen
      {...openThreadTitle(open)}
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
          onClick={() => onToolsOpenChange(true)}
        />
      }
      footer={
        <VStack gap={2} xstyle={styles.dock}>
          {error && !isSending && (
            <Banner
              status="error"
              collapsible={false}
              title="Error"
              description={error}
            />
          )}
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
              onClick={() => onToolsOpenChange(true)}
            />
          )}
          <Waiting
            prompts={prompts}
            waitingFor={thread?.waitingFor}
            hostName={connection.hostName}
            onAnswerPermission={onAnswerPermission}
            onAnswerQuestion={onAnswerQuestion}
          />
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
              threads,
              subAgents,
              sideThreads,
              thread?.projectId ?? null,
            )}
          >
            <ThreadTranscript
              entries={entries}
              historyLoaded={historyLoaded}
              historyError={historyError}
              onReloadHistory={onReloadHistory}
              older={older}
              sending={isSending}
              replyStartedAt={runningSince(open)}
              allowRetry={false}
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
          </NamedThreads>
        </VStack>
      </VStack>
      <ThreadToolsSheet
        isOpen={isToolsOpen}
        onOpenChange={onToolsOpenChange}
        subAgents={subAgents}
        sideThreads={sideThreads}
        onOpenThread={onOpenRelated}
      />
    </MobileScreen>
  );
}

function RateLimitNotice({ rateLimit }: { rateLimit: RateLimitResume }) {
  const at = formatClockTime(rateLimit.resetAt);
  return (
    <Banner
      status="warning"
      collapsible={false}
      title="Usage limit reached"
      description={
        rateLimit.armed
          ? `Resets at ${at}. This turn picks up automatically then.`
          : `Resets at ${at}. Resume this turn on your computer.`
      }
    />
  );
}

// In the message box's place: what the agent waits for, a permission first,
// as on the desktop.
function Waiting({
  prompts,
  waitingFor,
  hostName,
  onAnswerPermission,
  onAnswerQuestion,
}: Pick<
  ThreadScreenProps,
  "prompts" | "onAnswerPermission" | "onAnswerQuestion"
> & {
  waitingFor: RemoteThread["waitingFor"];
  hostName: string;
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
  if (prompts.length > 0 || waitingFor) {
    const isTooNew = prompts.length > 0 || waitingFor === "unknown";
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
  return (
    <Text type="supporting" color="secondary" justify="center">
      You can only read here for now. Write to this thread on {hostName}.
    </Text>
  );
}
