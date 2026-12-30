import type { GitWorktree } from "@ai-leash/core/types";
import { ChatSystemMessage } from "@astryxdesign/core/Chat";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { worktreePlace } from "../primitives/worktreePlace";

const styles = stylex.create({
  fill: { height: "100%", minHeight: 0 },
  // The status line stays put above the transcript, which scrolls under it.
  header: { flexShrink: 0, paddingBlock: spacingVars["--spacing-2"] },
  transcript: { flexGrow: 1, minHeight: 0 },
});

const STATUS = {
  running: { variant: "accent", label: "Running" },
  done: { variant: "success", label: "Finished" },
  error: { variant: "error", label: "Failed" },
} as const;

export interface SubAgentPanelProps {
  status: keyof typeof STATUS;
  // "sonnet (high)"; left out when it isn't known.
  model?: string | null;
  // Where it works, when that isn't where its thread does.
  worktree?: GitWorktree;
  // Its `ThreadTranscript`.
  transcript: ReactNode;
}

// A sub-agent's own thread: a transcript like any other, without a composer.
// Its status, its model and where it works are a system line pinned at the top, above the
// scrolling transcript, so how it's going stays in view however far down its
// work runs.
export default function SubAgentPanel({
  status,
  model,
  worktree,
  transcript,
}: SubAgentPanelProps) {
  const dot = STATUS[status];
  return (
    <VStack xstyle={styles.fill}>
      <VStack xstyle={styles.header}>
        <ChatSystemMessage
          icon={
            <StatusDot
              variant={dot.variant}
              label={dot.label}
              isPulsing={status === "running"}
            />
          }
        >
          {["Sub-agent", dot.label, model, worktree && worktreePlace(worktree)]
            .filter(Boolean)
            .join(" · ")}
        </ChatSystemMessage>
      </VStack>
      <VStack xstyle={styles.transcript}>{transcript}</VStack>
    </VStack>
  );
}
