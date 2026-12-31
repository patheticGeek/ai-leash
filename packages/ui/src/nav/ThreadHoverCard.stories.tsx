import type { UsageTotals } from "@ai-leash/core/types";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, waitFor } from "storybook/test";
import { HoverCardFrame } from "./HoverCardFrame";
import { fixtureThreads } from "./navFixtures";
import { ThreadHoverCard } from "./ThreadHoverCard";

const spent = (dollars: number): UsageTotals => ({
  tokens: {},
  costs: [{ amount: dollars, unit: "USD" }],
  turns: 1,
});

const LONG_TITLE =
  "Round every line of the cart to the currency's own smallest unit before adding the discounts, the taxes and the shipping";
// As long as a task's ID can be.
const LONG_ID = "PLATFORM-CHECKOUT-2026-48";

// The card's title is `lines` high. Only Storybook can tell: happy-dom lays
// nothing out, so everything is 0 high there.
async function expectTitleLines(title: HTMLElement, lines: number) {
  if (title.offsetHeight === 0) return;
  // The page's styles may still be loading.
  await waitFor(() => {
    const lineHeight = Number.parseFloat(getComputedStyle(title).lineHeight);
    expect(Math.round(title.offsetHeight / lineHeight)).toBe(lines);
  });
}

const meta = {
  title: "Nav/ThreadHoverCard",
  component: ThreadHoverCard,
  decorators: [
    (Story) => (
      <HoverCardFrame>
        <Story />
      </HoverCardFrame>
    ),
  ],
  args: {
    thread: fixtureThreads.cart,
    projectName: "shop",
    branchName: "fix/cart-totals",
  },
} satisfies Meta<typeof ThreadHoverCard>;

export default meta;
type Story = StoryObj<typeof meta>;

// Waiting for an approval, with two tasks to open.
export const TaskThread: Story = {
  args: {
    activity: { attention: "approval" },
    onOpenTask: fn(),
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByText("Waiting for you to approve an action"),
    ).toBeInTheDocument();
    await expect(canvas.getByText("cart")).toBeInTheDocument();
    await expect(canvas.getByText("ENG-482")).toBeInTheDocument();
    await expectTitleLines(
      canvas.getAllByText("Cart totals round the wrong way")[0],
      1,
    );
    await userEvent.click(canvas.getByText("Test the totals"));
    await expect(args.onOpenTask).toHaveBeenCalledWith("task-14");
  },
};

export const NoProject: Story = {
  args: {
    thread: fixtureThreads.loose,
    projectName: "No project",
    branchName: null,
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Home folder")).toBeInTheDocument();
  },
};

export const LeftToCleanUp: Story = {
  args: {
    thread: {
      ...fixtureThreads.cart,
      needsCleanup: true,
    },
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("Left something to clean up"),
    ).toBeInTheDocument();
  },
};

// Everything it can say at once, each part as long as it gets: the title is
// two lines, a task still one, its ID whole and its title cut, and pointing at
// a cut title shows no tooltip over the card.
export const LongEverything: Story = {
  args: {
    thread: {
      ...fixtureThreads.cart,
      title: LONG_TITLE,
      needsCleanup: true,
      worktreePath:
        "/home/sam/shop.worktrees/round-every-cart-line-before-discounts-and-taxes",
      linkedTasks: [
        { id: "task-7", number: 7, title: "Fix it" },
        { id: "task-12", number: 12, title: LONG_TITLE },
        { id: "task-14", number: 14, label: "ENG-482", title: LONG_TITLE },
        { id: "task-15", number: 15, label: LONG_ID, title: LONG_TITLE },
        { id: "task-16", number: 16, label: "ENG-483", title: "x".repeat(90) },
      ],
    },
    branchName: "sam/fix/round-every-cart-line-before-discounts-and-taxes",
    activity: { runningUnder: "2 sub-agents running", attention: "question" },
    usage: {
      own: spent(1.24),
      subAgents: { sub: spent(0.6) },
      subAgentTotal: spent(0.6),
      sideThreads: spent(12.5),
    },
    onOpenTask: fn(),
  },
  play: async ({ args, canvas, userEvent }) => {
    await expectTitleLines(canvas.getAllByText(LONG_TITLE)[0], 2);
    const rows = canvas.getAllByRole("listitem");
    await expect(rows).toHaveLength(5);
    const [short] = rows;
    for (const row of rows) {
      // happy-dom lays nothing out, so the heights only say something in
      // Storybook; that nothing in a row may wrap holds in both.
      await expect(row.getBoundingClientRect().height).toBe(
        short.getBoundingClientRect().height,
      );
      const id = row.firstElementChild as HTMLElement;
      await expect(id.scrollWidth).toBeLessThanOrEqual(id.offsetWidth);
    }
    await expect(canvas.getByText(LONG_ID)).toBeInTheDocument();
    for (const title of canvas.getAllByText(LONG_TITLE)) {
      await userEvent.hover(title);
      // Longer than a tooltip takes to open.
      await new Promise((resolve) => setTimeout(resolve, 400));
      await expect(
        document.querySelector("[role='tooltip']"),
      ).not.toBeInTheDocument();
      await expect(title.closest("[title]")).toBeNull();
    }
    // By keyboard: each title is a stop.
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(args.onOpenTask).toHaveBeenCalledWith("task-12");
  },
};

// A title without a space to break at still breaks, and stops at two lines.
export const UnbrokenTitle: Story = {
  args: { thread: { ...fixtureThreads.cart, title: "x".repeat(150) } },
  play: async ({ canvas }) => {
    await expectTitleLines(canvas.getByText("x".repeat(150)), 2);
  },
};
