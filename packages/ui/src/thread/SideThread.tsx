import { Button } from "@astryxdesign/core/Button";
import { ChatSystemMessage } from "@astryxdesign/core/Chat";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Icon } from "@astryxdesign/core/Icon";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { MessagesSquare, RotateCcw, TriangleAlert } from "lucide-react";
import TranscriptState from "./TranscriptState";

const styles = stylex.create({
  fill: { height: "100%", minHeight: 0 },
});

// What a side thread shows around its `ThreadPanel`: which thread it's for,
// at the top of its transcript (`leading`) and while that's empty
// (`emptyState`), and what stands in for it until it's open.

// `mainName`: the thread it's for ("the project thread", "Task 83").
export function SideThreadLine({ mainName }: { mainName: string }) {
  return (
    <ChatSystemMessage
      icon={<Icon icon={MessagesSquare} size="xsm" color="secondary" />}
    >
      {`Side thread for ${mainName}`}
    </ChatSystemMessage>
  );
}

export function SideThreadEmpty({ mainName }: { mainName: string }) {
  return (
    <EmptyState
      icon={<Icon icon={MessagesSquare} size="lg" color="secondary" />}
      title={`Side thread for ${mainName}`}
      description="Ask a quick side question. It reads that thread only when it needs to, and nothing here reaches it. Closing the tab throws it away."
    />
  );
}

export function SideThreadLoading() {
  return (
    <VStack xstyle={styles.fill} padding={4}>
      <TranscriptState state="loading" />
    </VStack>
  );
}

export function SideThreadError({
  error,
  onRetry,
}: {
  error: string;
  // Without it there's nothing to try again.
  onRetry?: () => void;
}) {
  return (
    <VStack xstyle={styles.fill} vAlign="center">
      <EmptyState
        icon={<Icon icon={TriangleAlert} size="lg" color="error" />}
        title="Couldn't open this side thread"
        description={`${error}. Close the tab and open a new side thread.`}
        actions={
          onRetry && (
            <Button
              variant="primary"
              label="Try again"
              icon={<Icon icon={RotateCcw} size="sm" />}
              onClick={onRetry}
            />
          )
        }
      />
    </VStack>
  );
}
