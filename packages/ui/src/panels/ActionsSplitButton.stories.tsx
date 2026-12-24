import type { ActionSummary } from "@ai-leash/core/types";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, screen, waitFor } from "storybook/test";
import { ActionsSplitButton } from "./ActionsSplitButton";
import { OpenInEditorButton } from "./OpenInEditorButton";

const base: ActionSummary = {
  id: "",
  name: "",
  command: "",
  running: false,
  status: null,
  runId: null,
  ptyId: null,
  exitCode: null,
  startedAt: null,
  endedAt: null,
  lastRun: false,
};
const ACTIONS: ActionSummary[] = [
  { ...base, id: "test", name: "test", command: "pnpm test" },
  {
    ...base,
    id: "dev",
    name: "dev",
    command: "pnpm dev",
    running: true,
    status: "running",
    lastRun: true,
  },
];

function Demo({ actions }: { actions: ActionSummary[] }) {
  const [last, setLast] = useState("none");
  return (
    <VStack gap={2}>
      <HStack gap={1}>
        <ActionsSplitButton
          actions={actions}
          onToggle={async (a) => setLast(`toggle ${a.id}`)}
        />
        <OpenInEditorButton
          command="code"
          onOpen={() => setLast("open in code")}
        />
      </HStack>
      <Text type="supporting">Last: {last}</Text>
    </VStack>
  );
}

const meta = {
  title: "Panels/ActionsSplitButton",
  component: Demo,
  args: { actions: ACTIONS },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

// The last-run action is on the button; the rest are in the menu beside it.
export const Keyboard: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(canvas.getByText("Last: toggle dev")).toBeInTheDocument(),
    );
    await userEvent.keyboard("{ArrowRight}{Enter}");
    const item = await screen.findByRole("menuitem", { name: "test" });
    await waitFor(() => expect(item).toHaveFocus());
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(canvas.getByText("Last: toggle test")).toBeInTheDocument(),
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Open in external editor" }),
    );
    await expect(canvas.getByText("Last: open in code")).toBeInTheDocument();
  },
};

// An action that isn't the one on the button is running: the menu's button is
// amber and names it.
export const OtherRunning: Story = {
  args: {
    actions: [
      {
        ...base,
        id: "test",
        name: "test",
        command: "pnpm test",
        lastRun: true,
      },
      { ...ACTIONS[1], lastRun: false },
    ],
  },
  play: async ({ canvas, userEvent }) => {
    const menu = canvas.getByRole("button", {
      name: "Other actions: dev running",
    });
    await userEvent.click(menu);
    await expect(
      await screen.findByRole("menuitem", { name: "dev" }),
    ).toBeInTheDocument();
  },
};
