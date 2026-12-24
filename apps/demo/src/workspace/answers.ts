// The visitor answers what an agent asks, in the thread or on the phone: the
// scene goes on from where the script answers.

import type { ElicitationAnswer } from "@ai-leash/core/types";
import { answersPermission, answersQuestion } from "./sceneData";
import type { Demo } from "./useDemo";

export const NOTHING_SENT = "This is a scripted demo: no agent runs here.";

export function answerPermission({ say, skipTo }: Demo, isApproved: boolean) {
  if (!isApproved) {
    say("The agent would carry on without it. This demo allows it.");
  }
  skipTo(answersPermission, NOTHING_SENT);
}

export function answerQuestion(
  { scene, position, say, skipTo }: Demo,
  answer: ElicitationAnswer,
) {
  const isScripted = scene.steps.some(
    (step) =>
      step.at > position &&
      step.kind === "user" &&
      step.action.type === "answer_elicitation" &&
      JSON.stringify(step.action.answer) === JSON.stringify(answer),
  );
  if (!isScripted) {
    say("The agent would go by that. This demo goes on with its own answer.");
  }
  skipTo(answersQuestion, NOTHING_SENT);
}
