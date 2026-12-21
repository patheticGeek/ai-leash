import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import PlanView from "./PlanView";

// A plan-mode proposal as an agent writes it: headings, steps, code.
const text = `# Add a Plan tab

Show the agent's plan-mode proposal in the side panel, with Approve and
Reject on it, instead of the composer's permission prompt.

## Steps

1. Carry the permission's kind (\`plan\`) from Rust.
2. Keep each thread's plans in its stream state.
3. Open the Plan tab when a plan arrives for approval.

\`\`\`ts
openPlanTab(threadId);
\`\`\`

## Risks

- A third-party agent may ask without sending its plan: show the request's
  own text then.
`;

const meta = {
  title: "Plan/PlanView",
  component: PlanView,
  args: {
    proposal: { planId: "plan", text, approval: "pending" },
    requestId: "story-request",
    onAnswer: () => {},
  },
  decorators: [
    (Story) => (
      <VStack width={380} height={640}>
        <Story />
      </VStack>
    ),
  ],
} satisfies Meta<typeof PlanView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WaitingForApproval: Story = {};

export const Approved: Story = {
  args: {
    proposal: { planId: "plan", text, approval: "approved" },
    requestId: null,
  },
};

export const Rejected: Story = {
  args: {
    proposal: { planId: "plan", text, approval: "rejected" },
    requestId: null,
  },
};

export const NoPlanYet: Story = { args: { proposal: null, requestId: null } };
