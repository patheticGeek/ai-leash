import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn } from "storybook/test";
import { COMPOSER_INSET_VAR } from "./composerInset";
import {
  SideThreadEmpty,
  SideThreadError,
  SideThreadLine,
  SideThreadLoading,
} from "./SideThread";
import SubAgentPanel from "./SubAgentPanel";
import { surface, thread } from "./storyFixtures";
import ThreadPanel from "./ThreadPanel";
import ThreadTranscript from "./ThreadTranscript";
import { useComposerInset } from "./useComposerInset";

const transcript = (
  <ThreadTranscript entries={thread} sending={false} surface={surface} />
);

// A composer that keeps its own draft, to show it isn't remounted.
function Draft({ onSend }: { onSend: () => void }) {
  const [draft, setDraft] = useState("");
  return (
    <TextInput
      label="Draft"
      value={draft}
      onChange={setDraft}
      onEnter={onSend}
    />
  );
}

function Panel() {
  const [isNewThread, setIsNewThread] = useState(true);
  const { transcriptRef, onComposerHeight } = useComposerInset(false);
  return (
    <VStack height={600}>
      <ThreadPanel
        isNewThread={isNewThread}
        hero={<Text type="display-2">What should the agent work on?</Text>}
        transcript={transcript}
        transcriptRef={transcriptRef}
        composer={
          <Draft
            onSend={() => {
              setIsNewThread(false);
              onComposerHeight(120);
            }}
          />
        }
        footer={<Text>The agent starts with</Text>}
      />
    </VStack>
  );
}

const meta = {
  title: "Thread/ThreadPanel",
  component: ThreadPanel,
  args: { isNewThread: false, transcript, composer: null },
} satisfies Meta<typeof ThreadPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

// The first message flips the landing to the transcript around the composer,
// which keeps its text and its focus.
export const FirstMessage: Story = {
  render: () => <Panel />,
  play: async ({ canvas, userEvent }) => {
    const draft = canvas.getByRole("textbox", { name: "Draft" });
    await expect(canvas.getByText("The agent starts with")).toBeVisible();
    await userEvent.type(draft, "Hello{Enter}");
    await expect(canvas.queryByText("The agent starts with")).toBeNull();
    const list = canvas.getByLabelText("Transcript");
    await expect(canvas.getByRole("textbox", { name: "Draft" })).toBe(draft);
    await expect(draft).toHaveValue("Hello");
    await expect(draft).toHaveFocus();
    // The transcript leaves room for the composer.
    const box = list.closest<HTMLElement>(`[style*="${COMPOSER_INSET_VAR}"]`);
    await expect(box).not.toBeNull();
  },
};

export const SubAgent: Story = {
  render: () => (
    <VStack height={600}>
      <SubAgentPanel
        status="running"
        model="sonnet (high)"
        worktree={{ path: "/code/shop.worktrees/a", branch: "fix/login" }}
        transcript={transcript}
      />
    </VStack>
  ),
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("Sub-agent · Running · sonnet (high) · fix/login"),
    ).toBeInTheDocument();
  },
};

const retry = fn();

export const SideThread: Story = {
  render: () => (
    <VStack gap={8}>
      <SideThreadLine mainName="Task 12" />
      <SideThreadEmpty mainName="Task 12" />
      <SideThreadLoading />
      <SideThreadError error="It's offline" onRetry={retry} />
    </VStack>
  ),
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getAllByText("Side thread for Task 12")).toHaveLength(
      2,
    );
    await expect(canvas.getByLabelText("Loading")).toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(retry).toHaveBeenCalled();
  },
};
