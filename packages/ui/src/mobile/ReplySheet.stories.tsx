import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen, within } from "storybook/test";
import { ReplySheet } from "./ReplySheet";
import { phone } from "./storyFixtures";

const reply = {
  text: "The redirect is fixed.",
  time: Date.UTC(2026, 5, 15, 10, 42),
  model: "Claude Code · Opus · High",
  workedFor: 95,
  canRetry: true,
};

const meta = {
  title: "Mobile/ReplySheet",
  component: ReplySheet,
  args: { isOpen: true, onClose: fn(), onRetry: fn(), reply },
  decorators: [phone],
} satisfies Meta<typeof ReplySheet>;

export default meta;
type Story = StoryObj<typeof meta>;

async function factTexts() {
  const list = await screen.findByRole("list", { name: "About this reply" });
  return within(list)
    .getAllByRole("listitem")
    .map((row) => row.textContent);
}

// Only the money is the cost; what else the turn reported has its own rows.
export const EverythingReported: Story = {
  args: {
    reply: {
      ...reply,
      report: {
        costs: [{ amount: 1.5, unit: "premium_requests" }],
        permissionDenials: 2,
        compactions: 1,
      },
    },
  },
  play: async () => {
    const facts = await factTexts();
    await expect(facts).toContain("Turn cost1.5 premium requests");
    await expect(facts).toContain("Permission denials2");
    await expect(facts).toContain("CompactedOnce");
  },
};

export const CompactedWithoutCost: Story = {
  args: { reply: { ...reply, report: { compactions: 3 } } },
  play: async () => {
    const facts = await factTexts();
    await expect(facts).toContain("Compacted3 times");
    await expect(facts.join()).not.toContain("Turn cost");
    await expect(facts.join()).not.toContain("Permission denials");
  },
};
