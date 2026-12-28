import type { Action, BackgroundTerminal } from "@ai-leash/core/types";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen, waitFor, within } from "storybook/test";
import { createStaticUiHost, UiHostProvider } from "../host";
import { OutputScreen, type OutputScreenProps } from "./OutputScreen";
import { connection, phone, useSheets } from "./storyFixtures";

const action: Action = {
  id: "dev",
  name: "dev",
  command: "pnpm dev",
  run: { terminalId: "r1", status: "running", startedAt: 1 },
};
const actionSubject = {
  type: "action" as const,
  action,
  onToggle: fn(),
  onSave: fn(async () => {}),
  onDelete: fn(),
};
const terminal: BackgroundTerminal = {
  id: "bg",
  threadId: "t1",
  command: "pnpm test --watch",
  cwd: "/code/studio",
  status: "running",
  startedAt: 1,
};
const copyText = fn(async () => {});
const host = createStaticUiHost({ copyText });

/** The app's xterm, stood in for. */
const boxRef = (box: HTMLDivElement | null) => {
  if (box) box.textContent = "$ pnpm dev";
};

const meta = {
  title: "Mobile/OutputScreen",
  component: OutputScreen,
  args: {
    connection,
    subtitle: "Fix the login redirect loop",
    subject: actionSubject,
    error: null,
    boxRef,
    isAtEnd: true,
    onScrollToEnd: fn(),
    outputText: () => "ready in 1.4s",
    sheet: null,
    onSheetChange: fn(),
    onBack: fn(),
    onRetry: fn(),
    onConnect: fn(),
  },
  decorators: [
    (Story) => (
      <UiHostProvider host={host}>
        <Story />
      </UiHostProvider>
    ),
    phone,
  ],
  render: Held,
} satisfies Meta<typeof OutputScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

function Held(args: OutputScreenProps) {
  const [sheet, onSheetChange] = useSheets(args.sheet, args.onSheetChange);
  return <OutputScreen {...args} sheet={sheet} onSheetChange={onSheetChange} />;
}

export const RunningAction: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByLabelText("Running")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Stop action" }));
    await expect(actionSubject.onToggle).toHaveBeenLastCalledWith(action);
    await userEvent.click(canvas.getByRole("button", { name: "Copy output" }));
    await expect(copyText).toHaveBeenCalledWith("ready in 1.4s");
    await expect(
      canvas.getByRole("button", { name: "Go to the end" }),
    ).toHaveAttribute("aria-disabled", "true");

    await userEvent.click(canvas.getByRole("button", { name: "dev options" }));
    const menu = within(await screen.findByRole("dialog", { name: "dev" }));
    await expect(
      menu.queryByRole("option", { name: "Show output" }),
    ).toBeNull();
    await userEvent.click(menu.getByRole("option", { name: "Edit" }));
    const form = within(
      await screen.findByRole("dialog", { name: "Edit action" }),
    );
    await expect(form.getByRole("textbox", { name: "Name" })).toHaveValue(
      "dev",
    );
    await userEvent.click(form.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await expect(args.onSheetChange).toHaveBeenLastCalledWith(null, true);
  },
};

export const ScrolledUp: Story = {
  args: { isAtEnd: false },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Go to the end" }),
    );
    await expect(args.onScrollToEnd).toHaveBeenCalled();
  },
};

export const AgentTerminal: Story = {
  args: { subject: { type: "terminal", terminal, onStop: fn() } },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("pnpm test --watch")).toBeVisible();
    await expect(canvas.queryByRole("button", { name: /options/ })).toBeNull();
    await userEvent.click(
      canvas.getByRole("button", { name: "Stop terminal" }),
    );
    const { subject } = args;
    if (subject.type === "terminal") {
      await expect(subject.onStop).toHaveBeenCalledWith("bg");
    }
  },
};

export const Finished: Story = {
  args: {
    subject: {
      type: "terminal",
      terminal: { ...terminal, status: "exited", exitCode: 0 },
      onStop: fn(),
    },
  },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("button", { name: /Stop/ })).toBeNull();
  },
};

export const ReadOnly: Story = {
  args: {
    cannotChange:
      "This phone can only read. Give it Read & write on studio-laptop, in Settings > Connectivity.",
  },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("button", { name: /action/ })).toBeNull();
    await expect(canvas.queryByRole("button", { name: /options/ })).toBeNull();
    await expect(
      canvas.getAllByText("This phone can only read")[0],
    ).toBeVisible();
  },
};

export const Gone: Story = {
  args: {
    subject: { type: "terminal", terminal: null, onStop: fn() },
    error: "That terminal is gone.",
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("That terminal is gone.")).toBeVisible();
  },
};
