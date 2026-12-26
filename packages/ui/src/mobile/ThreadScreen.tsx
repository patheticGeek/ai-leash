import {
  isAnswerable,
  type Lists,
  type RemotePrompt,
} from "@ai-leash/core/remote";
import { formatClockTime } from "@ai-leash/core/text";
import type {
  ElicitationAnswer,
  RateLimit,
  SubAgent,
  Thread,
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
import { createContext, useContext, useMemo } from "react";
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
import { ConnectionBanner } from "./ConnectionBanner";
import type { MobileConnection } from "./computers";
import { MobileScreen } from "./MobileScreen";
import { namedThreads, type OpenThread, openThreadTitle } from "./openThread";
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
  isToolsOpen,
  onToolsOpenChange,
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
          onClick={() => onToolsOpenChange(true)}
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
              onClick={() => onToolsOpenChange(true)}
            />
          )}
          <Waiting
            prompts={prompts}
            keptPrompt={keptPrompt}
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
              lists,
              subAgents,
              open?.kind === "thread" ? open.thread.projectId : undefined,
            )}
          >
            <ThreadTranscript
              entries={entries}
              historyLoaded={historyLoaded}
              historyError={historyError}
              onReloadHistory={onReloadHistory}
              older={older}
              sending={runningSince !== null}
              replyStartedAt={runningSince}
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

// In the message box's place: what the agent waits for, a permission first,
// as on the desktop.
function Waiting({
  prompts,
  keptPrompt,
  hostName,
  onAnswerPermission,
  onAnswerQuestion,
}: Pick<
  ThreadScreenProps,
  "prompts" | "keptPrompt" | "onAnswerPermission" | "onAnswerQuestion"
> & {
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
  return (
    <Text type="supporting" color="secondary" justify="center">
      You can only read here for now. Write to this thread on {hostName}.
    </Text>
  );
}
