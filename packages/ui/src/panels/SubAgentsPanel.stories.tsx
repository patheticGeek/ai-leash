import type { SubAgentJob } from "@ai-leash/core/workspace";
import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { expect, waitFor } from "storybook/test";
import { SubAgentsPanel } from "./SubAgentsPanel";

const styles = stylex.create({
  panel: { width: "24rem", height: "20rem" },
});

const NOW = Date.UTC(2026, 11, 21, 12, 0, 0);
const MINUTE = 60_000;

const AGENTS: SubAgentJob[] = [
  {
    subThreadId: "s1",
    ownerThreadId: "p",
    description: "Explore the auth flow",
    status: "running",
    startedAt: NOW - 2 * MINUTE,
    model: "sonnet",
    effort: "high",
  },
  {
    subThreadId: "s2",
    ownerThreadId: "side",
    description: "Write the redirect test",
    status: "done",
    startedAt: NOW - 30 * MINUTE,
    endedAt: NOW - 20 * MINUTE,
    model: "haiku",
  },
  {
    subThreadId: "s3",
    ownerThreadId: "p",
    description: "Profile the transcript",
    status: "error",
    startedAt: NOW - 50 * MINUTE,
    endedAt: NOW - 49 * MINUTE,
    model: "sonnet",
    rateLimitResetAt: NOW + 60 * MINUTE,
  },
];

const row = (job: Partial<SubAgentJob> & { subThreadId: string }) => ({
  ...AGENTS[0],
  ...job,
});

// With all there is to say about each.
const ELSEWHERE: SubAgentJob[] = [
  row({
    subThreadId: "e1",
    description: "Port the settings screen to the new form components",
    model: "Claude Code · claude-opus-5-6",
    worktree: {
      path: "/code/shop.worktrees/settings-forms",
      branch: "feature/settings-forms",
    },
  }),
  row({
    subThreadId: "e2",
    description: "Review the diff",
    model: "Codex · gpt-5",
    startedAt: NOW - 6 * MINUTE,
  }),
  row({
    subThreadId: "s2",
    ownerThreadId: "side",
    description: "Check that main still builds",
    status: "done",
    startedAt: NOW - 84 * MINUTE,
    endedAt: NOW - 10 * MINUTE,
    model: "haiku",
    effort: undefined,
    worktree: { path: "/code/shop", branch: "main", isPrimary: true },
  }),
  row({
    subThreadId: "e4",
    description: "Bisect the flaky test",
    status: "error",
    startedAt: NOW - 90 * MINUTE,
    endedAt: NOW - 88 * MINUTE,
    model: "sonnet",
    worktree: { path: "/code/shop.worktrees/bisect" },
  }),
];

function Demo({ initial }: { initial: SubAgentJob[] }) {
  const [agents, setAgents] = useState(initial);
  const [last, setLast] = useState("none");
  return (
    <VStack gap={2}>
      <Button variant="ghost" label="Before" />
      <VStack xstyle={styles.panel}>
        <SubAgentsPanel
          subAgents={agents}
          spend={{ s2: "$0.12" }}
          origin={{ side: "Side thread “Why two redirects?”" }}
          now={NOW}
          onRetry={() => setLast("retry")}
          onOpen={(a) => setLast(`open ${a.subThreadId}`)}
          onStop={(a) => setLast(`stop ${a.subThreadId}`)}
          onDelete={(a) => setAgents((all) => all.filter((x) => x !== a))}
        />
      </VStack>
      <Text type="supporting">Last: {last}</Text>
    </VStack>
  );
}

const meta = {
  title: "Panels/SubAgentsPanel",
  component: Demo,
  args: { initial: AGENTS },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

function openMenu(): HTMLElement {
  const menu = document.activeElement?.closest<HTMLElement>('[role="menu"]');
  if (!menu) throw new Error("no menu has focus");
  return menu;
}

// One tab stop: Tab goes past every row and its buttons. ↓ and Enter open a
// thread; the running row's Stop is in its menu; deleting a row moves focus
// to its neighbour.
export const Keyboard: Story = {
  play: async ({ canvas, userEvent }) => {
    const row = (name: string) =>
      canvas.getByRole("option", { name: new RegExp(name) });
    await userEvent.tab();
    await userEvent.tab();
    await expect(row("Explore the auth flow")).toHaveFocus();
    await userEvent.tab();
    await expect(document.body).toHaveFocus();
    await userEvent.tab({ shift: true });
    await expect(row("Explore the auth flow")).toHaveFocus();

    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    const menu = await waitFor(openMenu);
    await expect(menu.textContent).toContain("Stop sub-agent");
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Last: stop s1")).toBeInTheDocument();
    await waitFor(() => expect(row("Explore the auth flow")).toHaveFocus());

    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(canvas.getByText("Last: open s2")).toBeInTheDocument();
    await userEvent.keyboard("{ContextMenu}");
    await waitFor(openMenu);
    await userEvent.keyboard("{End}{Enter}");
    await waitFor(() => expect(row("Profile the transcript")).toHaveFocus());
    await expect(canvas.queryByText("Write the redirect test")).toBeNull();
  },
};

// A side thread's sub-agent says which one it's from; the thread's own don't.
export const FromASideThread: Story = {
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("option", { name: /Write the redirect test/ }),
    ).toHaveTextContent("Side thread “Why two redirects?”");
    await expect(
      canvas.getByRole("option", { name: /Explore the auth flow/ }),
    ).not.toHaveTextContent("Side thread");
  },
};

// Where one works is said only when it isn't where its thread does: by its
// branch, its folder without one, or as the main checkout.
export const Elsewhere: Story = {
  args: { initial: ELSEWHERE },
  play: async ({ canvas }) => {
    const option = (name: RegExp) => canvas.getByRole("option", { name });
    await expect(option(/Port the settings/)).toHaveTextContent(
      "feature/settings-forms",
    );
    await expect(option(/Check that main/)).toHaveTextContent(
      "Main checkout · main",
    );
    await expect(option(/Bisect/)).toHaveTextContent("bisect");
    await expect(option(/Review the diff/)).toHaveTextContent(
      /Codex · gpt-5 \(high\)/,
    );
  },
};

export const Empty: Story = { args: { initial: [] } };
