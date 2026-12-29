import type { UsageTotals } from "@ai-leash/core/types";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { HoverCardFrame } from "./HoverCardFrame";
import { FIXTURE_NOW } from "./navFixtures";
import { ProjectHoverCard } from "./ProjectHoverCard";

const spent = (dollars: number): UsageTotals => ({
  tokens: {},
  costs: [{ amount: dollars, unit: "USD" }],
  turns: 1,
});

const meta = {
  title: "Nav/ProjectHoverCard",
  component: ProjectHoverCard,
  decorators: [
    (Story) => (
      <HoverCardFrame>
        <Story />
      </HoverCardFrame>
    ),
  ],
  args: {
    name: "shop",
    path: "/home/sam/shop",
    branchName: "main",
    openThreadCount: 3,
  },
} satisfies Meta<typeof ProjectHoverCard>;

export default meta;
type Story = StoryObj<typeof meta>;

// A project with a board: tasks by column (empty ones left out) and what its
// project thread is doing and spent.
export const WithBoard: Story = {
  args: {
    tasks: { inProgress: 2, review: 1, todo: 4, backlog: 0 },
    thread: { lastReplyAt: FIXTURE_NOW / 1000 - 240 },
    activity: { runningUnder: "2 sub-agents running" },
    usage: {
      own: spent(1.24),
      subAgents: { sub: spent(0.6) },
      subAgentTotal: spent(0.6),
    },
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("2 in progress · 1 in review · 4 todo"),
    ).toBeInTheDocument();
    await expect(canvas.getByText("2 sub-agents running")).toBeInTheDocument();
    await expect(canvas.getByText("3 open")).toBeInTheDocument();
    await expect(canvas.getByText("Last reply")).toBeInTheDocument();
    await expect(canvas.getByText("Project thread")).toBeInTheDocument();
  },
};

// One just added: no board, no project thread, no threads.
export const JustAdded: Story = {
  args: { branchName: null, openThreadCount: 0 },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("None open")).toBeInTheDocument();
    await expect(canvas.queryByText("Tasks")).not.toBeInTheDocument();
    await expect(canvas.queryByText("Last reply")).not.toBeInTheDocument();
  },
};
