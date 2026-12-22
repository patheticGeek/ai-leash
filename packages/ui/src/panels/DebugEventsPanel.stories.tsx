import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import { DebugEventsPanel } from "./DebugEventsPanel";

const meta = {
  title: "Panels/DebugEventsPanel",
  component: DebugEventsPanel,
  args: {
    events: [
      {
        id: 1,
        threadId: "t1",
        direction: "sent",
        event: "session/new",
        payload: { cwd: "/r" },
        receivedAt: 1_700_000_000_000,
      },
      {
        id: 2,
        threadId: "t1",
        direction: "received",
        event: "session/new/response",
        payload: { threadId: "s-1" },
        receivedAt: 1_700_000_001_000,
      },
    ],
    titles: { t1: "Fix the login redirect" },
    activeThreadId: "t1",
    frame: { x: 16, y: 16, width: 420, height: 360 },
    onClear: fn(),
    onClose: fn(),
    onDragStart: fn(),
    onResizeStart: fn(),
  },
} satisfies Meta<typeof DebugEventsPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Keyboard: Story = {
  play: async ({ canvas, userEvent, args }) => {
    await expect(canvas.getByText("session/new")).toBeInTheDocument();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(args.onClear).toHaveBeenCalled();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(args.onClose).toHaveBeenCalled();
  },
};

export const Empty: Story = {
  args: { events: [] },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No ACP events yet")).toBeInTheDocument();
  },
};
