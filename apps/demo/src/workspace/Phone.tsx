// The phone in the user's hand, on a feed of made-up videos. What a thread
// asks takes it over: the phone app's own screen, as its distraction killer
// shows it over any other app.

import type { AnswerablePrompt } from "@ai-leash/core/remote";
import { isTurnRunning } from "@ai-leash/core/transcript";
import type { Thread } from "@ai-leash/core/types";
import { DemoPhone, type PhoneVideo } from "@ai-leash/ui/demo";
import { TakeoverScreen } from "@ai-leash/ui/mobile";
import { Armchair, Bird, Cat, Pizza, Soup, Turtle } from "lucide-react";
import { answerPermission, answerQuestion } from "./answers";
import { PROJECT, threadById } from "./project";
import type { Demo } from "./useDemo";

// The computer the phone is paired with.
const HOST_NAME = "studio-laptop";

const VIDEOS: readonly PhoneVideo[] = [
  { icon: Cat, color: "pink", caption: "My cat reviews every box I own" },
  { icon: Soup, color: "orange", caption: "I put my soup in ABC order" },
  {
    icon: Bird,
    color: "blue",
    caption: "Asking a duck for directions, day 94",
  },
  {
    icon: Pizza,
    color: "red",
    caption: "Is a folded pizza a sandwich? Part 12",
  },
  { icon: Turtle, color: "green", caption: "Turtle 100 m final (full race)" },
  { icon: Armchair, color: "purple", caption: "Rating chairs I can't sit on" },
];

export function Phone({ demo, isNarrow }: { demo: Demo; isNarrow: boolean }) {
  const { shown, scene, visitor, change } = demo;
  if (!shown.phone) return null;
  const { meta, state } = shown.threads[scene.thread.id];
  const running = isTurnRunning(state);
  const thread: Thread = {
    id: meta.id,
    title: meta.title,
    projectId: PROJECT,
    taskNumber: threadById(meta.id)?.taskNumber,
    state: running ? "running" : "finished",
    updatedAt: 0,
  };
  const prompts: AnswerablePrompt[] = [];
  if (shown.permission) {
    prompts.push({ kind: "permission", request: shown.permission });
  }
  if (shown.elicitation) {
    prompts.push({ kind: "question", request: shown.elicitation });
  }
  const waiting = prompts.filter((p) => p.request.id !== visitor.putOffId);
  return (
    <DemoPhone
      videos={VIDEOS}
      swipes={shown.phone.swipes}
      isCentred={isNarrow}
      takeover={
        waiting.length > 0 && (
          <TakeoverScreen
            connection={{ phase: "connected", hostName: HOST_NAME }}
            projects={[{ id: PROJECT, name: PROJECT, lastOpenedAt: 0 }]}
            threads={[thread]}
            prompts={waiting}
            onAnswerPermission={(_, isApproved) =>
              answerPermission(demo, isApproved)
            }
            onAnswerQuestion={(_, answer) => answerQuestion(demo, answer)}
            onDismiss={() => change({ putOffId: waiting[0].request.id })}
          />
        )
      }
      notice={
        !running && state.info.lastTurn
          ? { from: HOST_NAME, title: meta.title, text: "Finished" }
          : null
      }
    />
  );
}
