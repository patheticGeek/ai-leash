import {
  type AnswerablePrompt,
  type Lists,
  promptThreadId,
} from "@ai-leash/core/remote";
import type { ElicitationAnswer } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Center } from "@astryxdesign/core/Center";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import ElicitationPrompt from "../thread/ElicitationPrompt";
import PermissionPrompt from "../thread/PermissionPrompt";
import { TouchPromptsContext } from "../thread/promptContext";
import type { MobileConnection } from "./computers";
import { MobileScreen } from "./MobileScreen";
import { projectNameOf, threadName } from "./threadRows";

const styles = stylex.create({
  centre: { minHeight: "100%" },
  prompt: { width: "100%" },
});

export interface TakeoverScreenProps extends Lists {
  connection: MobileConnection;
  // One is shown at a time, the first, with the computer and thread it's from.
  // The rest only count, and can be other computers'.
  prompts: readonly AnswerablePrompt[];
  onAnswerPermission: (
    requestId: string,
    isApproved: boolean,
    feedback?: string,
  ) => void;
  // The computer takes feedback on a plan.
  canRejectWithFeedback?: boolean;
  onAnswerQuestion: (requestId: string, answer: ElicitationAnswer) => void;
  // Leaves everything waiting.
  onDismiss: () => void;
}

// What an agent waits on the user for, over the whole screen: the distraction
// killer. The desktop's own prompts, sized for a finger, with the thread they
// come from above them.
export function TakeoverScreen({
  connection,
  projects,
  threads,
  prompts,
  onAnswerPermission,
  canRejectWithFeedback,
  onAnswerQuestion,
  onDismiss,
}: TakeoverScreenProps) {
  const prompt = prompts[0];
  if (!prompt) return null;
  const thread = threads.find((t) => t.id === promptThreadId(prompt));
  const projectName = thread && projectNameOf(thread, projects);
  return (
    <MobileScreen
      title="An agent needs you"
      subtitle={
        prompts.length > 1
          ? `1 of ${prompts.length} · ${connection.hostName}`
          : connection.hostName
      }
      end={
        <Button variant="ghost" size="lg" label="Not now" onClick={onDismiss} />
      }
    >
      <Center xstyle={styles.centre}>
        <VStack gap={4} maxWidth={560} xstyle={styles.prompt}>
          <VStack>
            <Text type="large" maxLines={2}>
              {threadName(thread, projects)}
            </Text>
            {projectName && (
              <Text type="supporting" color="secondary">
                {projectName}
              </Text>
            )}
          </VStack>
          {connection.phase !== "connected" && (
            <Banner
              status="error"
              title={`Not connected to ${connection.hostName}`}
              description="You can answer once it's back."
            />
          )}
          <TouchPromptsContext value={true}>
            {prompt.kind === "permission" ? (
              <PermissionPrompt
                requests={[prompt.request]}
                canRejectWithFeedback={canRejectWithFeedback}
                onRespond={(isApproved, id, ...feedback) =>
                  onAnswerPermission(id, isApproved, ...feedback)
                }
              />
            ) : (
              <ElicitationPrompt
                requests={[prompt.request]}
                onRespond={(answer, id) => onAnswerQuestion(id, answer)}
              />
            )}
          </TouchPromptsContext>
        </VStack>
      </Center>
    </MobileScreen>
  );
}
