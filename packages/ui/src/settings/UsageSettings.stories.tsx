import { type Period, periodRange } from "@ai-leash/core/workspace";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn } from "storybook/test";
import { UsageSettings } from "./UsageSettings";

const NOW = Date.UTC(2026, 11, 21, 12);

const AGENTS = ["claude", "copilot", "gemini"];
const SNAPSHOTS = AGENTS.map((agentId) => ({
  agentId,
  agentLabel: agentId,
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
          primary: true,
        },
      ],
    },
  ],
}));

function Demo({
  onChange,
  onPeriodChange,
}: {
  onChange: (patch: object) => void;
  onPeriodChange: (period: Period) => void;
}) {
  const [period, setPeriod] = useState<Period>("week");
  return (
    <UsageSettings
      values={{
        showUsageInSidebar: true,
        sidebarUsageAgents: ["claude", "copilot"],
      }}
      onChange={onChange}
      snapshots={SNAPSHOTS}
      agentName={(id) => id}
      now={NOW}
      spend={{
        period,
        onPeriodChange: (next) => {
          setPeriod(next);
          onPeriodChange(next);
        },
        range: periodRange(period, NOW),
        rows: [
          {
            at: NOW / 1000 - 3600,
            projectId: "p1",
            projectName: "website",
            backendId: "claude",
            model: "opus",
            costs: [{ amount: 1.5, unit: "USD" }],
          },
        ],
        isLoading: false,
        error: null,
      }}
    />
  );
}

const meta = {
  title: "Settings/UsageSettings",
  component: Demo,
  args: { onChange: fn(), onPeriodChange: fn() },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

// Two agents at most in the nav panel: the third can't be checked until one is
// unchecked.
export const Limits: Story = {
  play: async ({ canvas, userEvent, args }) => {
    const boxes = canvas.getAllByRole("checkbox", {
      name: /Show in nav panel/,
    });
    await expect(boxes).toHaveLength(3);
    await expect(boxes[2]).not.toBeChecked();
    boxes[0].focus();
    await userEvent.keyboard(" ");
    await expect(args.onChange).toHaveBeenCalledWith({
      sidebarUsageAgents: ["copilot"],
    });
  },
};

export const Spend: Story = {
  play: async ({ canvas, userEvent, args }) => {
    await expect(canvas.getAllByText("$1.50").length).toBeGreaterThan(0);
    canvas.getByRole("radio", { name: "Week" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    await expect(args.onPeriodChange).toHaveBeenCalledWith("month");
  },
};
