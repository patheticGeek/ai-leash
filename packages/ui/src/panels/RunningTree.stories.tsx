import type { RunningNode } from "@ai-leash/core/workspace";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { expect, waitFor } from "storybook/test";
import { RunningTree } from "./RunningTree";

const styles = stylex.create({
  tree: { width: "28rem" },
});

const NOW = Date.UTC(2026, 11, 21, 12, 0, 0);
const MINUTE = 60_000;

function Demo() {
  const [last, setLast] = useState("none");
  const [isLimitedShown, setIsLimitedShown] = useState(true);
  const nodes: RunningNode[] = [
    {
      id: "a1",
      kind: "sub-agent",
      label: "Explore the auth flow",
      status: "running",
      startedAt: NOW - 3 * MINUTE,
      onOpen: () => setLast("open a1"),
      onStop: () => setLast("stop a1"),
      children: [
        {
          id: "c1",
          kind: "command",
          label: "pnpm test --watch",
          status: "running",
          startedAt: NOW - MINUTE,
          onOpen: () => setLast("open c1"),
          onStop: () => setLast("stop c1"),
        },
      ],
    },
    ...(isLimitedShown
      ? [
          {
            id: "a2",
            kind: "sub-agent" as const,
            label: "Profile the transcript",
            status: "limited" as const,
            startedAt: NOW - 9 * MINUTE,
            resetsAt: NOW + 60 * MINUTE,
            onOpen: () => setLast("open a2"),
            onDismiss: () => setIsLimitedShown(false),
          },
        ]
      : []),
  ];
  return (
    <VStack gap={2} xstyle={styles.tree}>
      <RunningTree label="Running" now={NOW} nodes={nodes} />
      <Text type="supporting">Last: {last}</Text>
    </VStack>
  );
}

const meta = {
  title: "Panels/RunningTree",
  component: Demo,
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

function openMenu(): HTMLElement {
  const menu = document.activeElement?.closest<HTMLElement>('[role="menu"]');
  if (!menu) throw new Error("no menu has focus");
  return menu;
}

// One tab stop; a sub-agent starts expanded, ← folds it and → unfolds it;
// Enter opens a row, and Stop is in its menu.
export const Keyboard: Story = {
  play: async ({ canvas, userEvent }) => {
    const row = (name: string) =>
      canvas.getByRole("treeitem", { name: new RegExp(name) });
    await userEvent.tab();
    const agent = row("Explore the auth flow");
    await expect(agent).toHaveFocus();
    await expect(agent).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{ArrowRight}{Enter}");
    await expect(canvas.getByText("Last: open c1")).toBeInTheDocument();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await waitFor(openMenu);
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Last: stop c1")).toBeInTheDocument();
    await waitFor(() => expect(row("pnpm test")).toHaveFocus());
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    await waitFor(() =>
      expect(canvas.queryByText("pnpm test --watch")).toBeNull(),
    );
    await userEvent.tab();
    await expect(document.body).toHaveFocus();
  },
};

// A mouse folds a branch with its chevron, which opens nothing.
export const ChevronFolds: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Collapse", hidden: true }),
    );
    await waitFor(() =>
      expect(canvas.queryByText("pnpm test --watch")).toBeNull(),
    );
    await expect(canvas.getByText("Last: none")).toBeInTheDocument();
  },
};
