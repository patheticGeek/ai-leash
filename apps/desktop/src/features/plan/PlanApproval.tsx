import { Button } from "@astryxdesign/core/Button";
import { TextArea } from "@astryxdesign/core/TextArea";
import { ShieldAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { focusComposerAfterAnswer } from "../thread/components/popovers/focusComposerAfterAnswer";
import PromptCard, {
  ButtonKbd,
} from "../thread/components/popovers/PromptCard";

// The Plan tab's approval card: the plan-mode proposal's permission request
// (`isPlanTabRequest`), on the prompt card every "waiting on you" surface
// uses (`PromptCard`), so its keys are the prompts' own: Enter (or 1)
// approves, Esc (or 2) rejects, 3 rejects with feedback, which opens a
// field for it; there Enter sends the feedback with the rejection and Esc
// goes back. A rejection with feedback goes to the agent, which revises the
// plan (`acp/permissions.rs`).
export default function PlanApproval({
  requestId,
  onAnswer,
}: {
  // The pending request: a new one re-focuses, re-announces and re-arms.
  requestId: string;
  onAnswer: (approved: boolean, feedback?: string) => void;
}) {
  const [feedbackFor, setFeedbackFor] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const isWritingFeedback = feedbackFor === requestId;
  const fieldRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (isWritingFeedback) fieldRef.current?.focus();
  }, [isWritingFeedback]);

  function answer(approved: boolean, withFeedback?: string) {
    onAnswer(approved, withFeedback?.trim() || undefined);
    setFeedbackFor(null);
    setFeedback("");
    focusComposerAfterAnswer();
  }

  return (
    <PromptCard
      promptId={requestId}
      icon={ShieldAlert}
      label="Plan approval"
      heading="Wants to start on this plan"
      announcement={
        isWritingFeedback
          ? "Write what should change. Enter sends it with the rejection, Escape goes back."
          : "The agent's plan needs approval. Enter approves, Escape rejects, 3 rejects with feedback."
      }
      optionCount={isWritingFeedback ? 0 : 3}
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
        isWritingFeedback ? (
          <>
            <Button
              variant="primary"
              size="sm"
              label="Reject with feedback"
              tooltip="Send your feedback with the rejection (Enter)"
              endContent={<ButtonKbd keys="enter" />}
              onClick={() => answer(false, feedback)}
            />
            <Button
              variant="ghost"
              size="sm"
              label="Back"
              tooltip="Back (Esc)"
              endContent={<ButtonKbd keys="escape" />}
              onClick={() => setFeedbackFor(null)}
            />
          </>
        ) : (
          <>
            <Button
              variant="primary"
              size="sm"
              label="Approve"
              tooltip="Approve the plan (Enter or 1)"
              endContent={<ButtonKbd keys="enter" />}
              onClick={() => answer(true)}
            />
            <Button
              variant="secondary"
              size="sm"
              label="Reject"
              tooltip="Reject the plan (Esc or 2)"
              endContent={<ButtonKbd keys="escape" />}
              onClick={() => answer(false)}
            />
            <Button
              variant="secondary"
              size="sm"
              label="Reject with feedback"
              tooltip="Say what should change (3)"
              endContent={<ButtonKbd keys="3" />}
              onClick={() => setFeedbackFor(requestId)}
            />
          </>
        )
      }
    >
      {isWritingFeedback && (
        <TextArea
          ref={fieldRef}
          label="Feedback"
          isLabelHidden
          size="sm"
          rows={3}
          value={feedback}
          onChange={setFeedback}
          placeholder="What should change? The agent revises the plan."
          width="100%"
        />
      )}
    </PromptCard>
  );
}
