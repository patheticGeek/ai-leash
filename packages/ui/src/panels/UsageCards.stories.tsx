import type { QuotaSnapshot } from "@ai-leash/core/types";
import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import { expect } from "storybook/test";
import { QuotaDetails } from "./QuotaDetails";
import { UsageCards } from "./UsageCards";

const styles = stylex.create({ panel: { width: "18rem" } });

const NOW = Date.UTC(2026, 11, 21, 12);
const SNAPSHOT: QuotaSnapshot = {
  agentId: "claude",
  agentLabel: "Claude Code",
  receivedAt: NOW - 60_000,
  pools: [
    {
      poolId: "plan",
      label: "Plan",
      meters: [
        {
          meterId: "session",
          label: "Session",
          usedPercent: 42,
          resetsAt: "2026-12-21T15:00:00Z",
          primary: true,
        },
        {
          meterId: "week",
          label: "Week",
          usedPercent: 91,
          status: "warning",
          resetsAt: "2026-12-24T12:00:00Z",
          primary: true,
        },
      ],
    },
  ],
};

const meta = {
  title: "Panels/UsageCards",
  component: UsageCards,
  args: { agents: [{ name: "Claude Code", snapshot: SNAPSHOT }], now: NOW },
  decorators: [
    (Story) => (
      <VStack xstyle={styles.panel}>
        <Story />
      </VStack>
    ),
  ],
} satisfies Meta<typeof UsageCards>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Cards: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Claude Code")).toBeInTheDocument();
  },
};

// What the card's hover shows, and Settings > Usage's Limits.
export const Details: Story = {
  render: ({ now }) => <QuotaDetails snapshot={SNAPSHOT} now={now} />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Session")).toBeInTheDocument();
    await expect(canvas.getByText("42%")).toBeInTheDocument();
  },
};
