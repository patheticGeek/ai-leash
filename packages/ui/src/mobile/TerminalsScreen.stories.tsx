import type { BackgroundTerminal } from "@ai-leash/core/types";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, within } from "storybook/test";
import { connection, phone, rowOf } from "./storyFixtures";
import { TerminalsScreen } from "./TerminalsScreen";

// The stories' clock is at 2026-01-12 15:30.
const NOW = Date.UTC(2026, 0, 12, 15, 30) / 1000;
const terminal = (
  id: string,
  command: string,
  status: BackgroundTerminal["status"],
  exitCode?: number,
): BackgroundTerminal => ({
  id,
  threadId: "t1",
  command,
  cwd: "/code/studio",
  status,
  exitCode,
  startedAt: NOW - 192,
});
const terminals: BackgroundTerminal[] = [
  { ...terminal("a", "pnpm test --watch", "running"), title: "Tests" },
  terminal("b", "pnpm build", "exited", 1),
];

const meta = {
  title: "Mobile/TerminalsScreen",
  component: TerminalsScreen,
  args: {
    connection,
    subtitle: "Fix the login redirect loop",
    terminals,
    shells: [],
    onNew: fn(),
    onOpenShell: fn(),
    onCloseShell: fn(),
    error: null,
    onReload: fn(),
    onOpen: fn(),
    onStop: fn(),
    onBack: fn(),
    onRetry: fn(),
    onConnect: fn(),
  },
  decorators: [phone],
} satisfies Meta<typeof TerminalsScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Rows: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const running = rowOf(canvas, "Tests, Running");
    await expect(running).toHaveTextContent("3m 12s");
    running.focus();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(args.onOpen).toHaveBeenLastCalledWith("b");
    await userEvent.click(
      within(running).getByRole("button", { name: "Stop terminal" }),
    );
    await expect(args.onStop).toHaveBeenCalledWith("a");
    await expect(args.onOpen).toHaveBeenCalledTimes(1);
  },
};

export const Empty: Story = {
  args: { terminals: [] },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No terminals")).toBeVisible();
  },
};

// The computer hasn't said which shells there are.
export const ShellsLoading: Story = {
  args: { terminals: [], shells: undefined },
  play: async ({ canvas }) => {
    await expect(canvas.queryByText("No terminals")).not.toBeInTheDocument();
  },
};

export const ReadOnly: Story = {
  args: {
    cannotUse:
      "This phone can only read. Give it Read & write on studio-laptop, in Settings > Connectivity.",
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("This phone can only read")).toBeVisible();
    await expect(
      canvas.getByText(/Give it Read & write on studio-laptop/),
    ).toBeVisible();
    await expect(canvas.queryByRole("option")).toBeNull();
  },
};

export const ComputerTooOld: Story = {
  args: {
    terminals: undefined,
    cannotOpen:
      "Update AI Leash on studio-laptop to see its terminals from here.",
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No terminals to show")).toBeVisible();
  },
};

export const NotLoaded: Story = {
  args: { terminals: undefined, error: "This thread isn't there." },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.onReload).toHaveBeenCalled();
  },
};

export const Yours: Story = {
  args: {
    shells: [
      { id: "own", title: "~/code/studio", isBusy: false },
      { id: "busy", title: "htop", isBusy: true },
    ],
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("Yours")).toBeVisible();
    await userEvent.click(rowOf(canvas, "htop, Running"));
    await expect(args.onOpenShell).toHaveBeenLastCalledWith("busy");
    const idle = rowOf(canvas, "~/code/studio");
    await userEvent.click(
      within(idle).getByRole("button", { name: "Close terminal" }),
    );
    await expect(args.onCloseShell).toHaveBeenCalledWith("own");
    await expect(args.onOpenShell).toHaveBeenCalledTimes(1);
    await userEvent.click(canvas.getByRole("button", { name: "New terminal" }));
    await expect(args.onNew).toHaveBeenCalled();
  },
};

export const OnlyYours: Story = {
  args: {
    terminals: [],
    shells: [{ id: "own", title: "Terminal 1", isBusy: false }],
  },
  play: async ({ canvas }) => {
    await expect(canvas.queryByText("No terminals")).toBeNull();
    await expect(canvas.queryByText("Started by the agent")).toBeNull();
  },
};
