import { VStack } from "@astryxdesign/core/Stack";
import { TextArea } from "@astryxdesign/core/TextArea";
import * as stylex from "@stylexjs/stylex";
import { ShieldAlert } from "lucide-react";
import { useContext, useEffect, useRef, useState } from "react";
import { Markdown } from "../primitives";
import PromptCard, { PromptButton, type PromptQueue } from "./PromptCard";
import { TouchPromptsContext } from "./promptContext";

const styles = stylex.create({
  // The keyboard has half the phone's screen while the feedback is written.
  plan: { maxHeight: "40dvh", overflowY: "auto" },
  planAbove: { maxHeight: "20dvh" },
});

// The plan view's approval card: the plan-mode proposal's permission
// request, on the prompt card every "waiting on you" surface
// uses (`PromptCard`), so its keys are the prompts' own: Enter (or 1)
// approves, Esc (or 2) rejects, 3 rejects with feedback, which opens a
// field for it; there Enter sends the feedback with the rejection and Esc
// goes back. A rejection with feedback goes to the agent, which revises the
// plan (`acp/permissions.rs`). The phone has it in its permission prompt
// (`PermissionPrompt`), with the plan in it.
export default function PlanApproval({
  requestId,
  plan,
  detail,
  queue,
  canGiveFeedback = true,
  onAnswer,
  onAnswered,
}: {
  // The pending request: a new one re-focuses, re-announces and re-arms.
  requestId: string;
  // The plan, where it isn't on screen already.
  plan?: string;
  // Muted, after the heading: who's asking.
  detail?: string;
  // The others that wait.
  queue?: PromptQueue;
  // Off for a computer too old to take it.
  canGiveFeedback?: boolean;
  onAnswer: (approved: boolean, feedback?: string) => void;
  // After an answer: where the app puts the focus back.
  onAnswered?: () => void;
}) {
  const [feedbackFor, setFeedbackFor] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const isWritingFeedback = feedbackFor === requestId;
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const isTouch = useContext(TouchPromptsContext);

  useEffect(() => {
    if (isWritingFeedback) fieldRef.current?.focus();
  }, [isWritingFeedback]);

  function answer(approved: boolean, withFeedback?: string) {
    onAnswer(approved, withFeedback?.trim() || undefined);
    setFeedbackFor(null);
    setFeedback("");
    onAnswered?.();
  }

  const approve = (
    <PromptButton
      variant="primary"
      label="Approve"
      tooltip="Approve the plan (Enter or 1)"
      keys="enter"
      onClick={() => answer(true)}
    />
  );
  const reject = (
    <PromptButton
      variant="secondary"
      label="Reject"
      tooltip="Reject the plan (Esc or 2)"
      keys="escape"
      onClick={() => answer(false)}
    />
  );
  const sendFeedback = (
    <PromptButton
      variant="primary"
      label="Reject with feedback"
      tooltip="Send your feedback with the rejection (Enter)"
      keys="enter"
      // It comes up under the finger that opened the field.
      isDisabled={isTouch && !feedback.trim()}
      onClick={() => answer(false, feedback)}
    />
  );
  const back = (
    <PromptButton
      variant="ghost"
      label="Back"
      tooltip="Back (Esc)"
      keys="escape"
      onClick={() => setFeedbackFor(null)}
    />
  );

  return (
    <PromptCard
      promptId={requestId}
      icon={ShieldAlert}
      label="Plan approval"
      heading="Wants to start on this plan"
      announcement={
        isWritingFeedback
          ? "Write what should change. Enter sends it with the rejection, Escape goes back."
          : `The agent's plan needs approval. Enter approves, Escape rejects${canGiveFeedback ? ", 3 rejects with feedback" : ""}.`
      }
      detail={detail}
      queue={queue}
      optionCount={isWritingFeedback ? 0 : canGiveFeedback ? 3 : 2}
      onKeyAction={(action) => {
        if (isWritingFeedback) {
          if (action.type === "primary") answer(false, feedback);
          else if (action.type === "refuse") setFeedbackFor(null);
          return;
        }
        if (action.type === "primary") answer(true);
        else if (action.type === "refuse") answer(false);
        else if (action.index === 0) answer(true);
        else if (action.index === 1) answer(false);
        else if (action.index === 2) setFeedbackFor(requestId);
      }}
      actions={
        // The phone has the safe one away from the thumb.
        isWritingFeedback ? (
          isTouch ? (
            <>
              {back}
              {sendFeedback}
            </>
          ) : (
            <>
              {sendFeedback}
              {back}
            </>
          )
        ) : (
          <>
            {isTouch ? (
              <>
                {reject}
                {approve}
              </>
            ) : (
              <>
                {approve}
                {reject}
              </>
            )}
            {canGiveFeedback && (
              <PromptButton
                variant="secondary"
                label="Reject with feedback"
                tooltip="Say what should change (3)"
                keys="3"
                onClick={() => setFeedbackFor(requestId)}
              />
            )}
          </>
        )
      }
    >
      {plan && (
        <VStack
          tabIndex={0}
          role="group"
          aria-label="Plan"
          xstyle={[styles.plan, isWritingFeedback && styles.planAbove]}
        >
          <Markdown content={plan} />
        </VStack>
      )}
      {isWritingFeedback && (
        <TextArea
          ref={fieldRef}
          label="Feedback"
          isLabelHidden
          size={isTouch ? undefined : "sm"}
          rows={3}
          value={feedback}
          onChange={setFeedback}
          // The phone's makes a new line, as in its message box.
          onKeyDown={(e) => {
            if (isTouch && e.key === "Enter") e.stopPropagation();
          }}
          placeholder="What should change? The agent revises the plan."
          width="100%"
        />
      )}
    </PromptCard>
  );
}
