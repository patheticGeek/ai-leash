import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, waitFor, within } from "storybook/test";
import { createStaticUiHost, UiHostProvider } from "../host";
import { connection, phone, useSheets } from "./storyFixtures";
import { TerminalScreen, type TerminalScreenProps } from "./TerminalScreen";

const copyText = fn(async () => {});
const host = createStaticUiHost({ copyText });

/** The app's xterm, stood in for. */
const boxRef = (box: HTMLDivElement | null) => {
  if (box) box.textContent = "❯ git status";
};

const meta = {
  title: "Mobile/TerminalScreen",
  component: TerminalScreen,
  args: {
    connection,
    title: "~/code/studio",
    subtitle: "Fix the login redirect loop",
    isBusy: false,
    automaticTitle: "~/code/studio",
    boxRef,
    isAtEnd: true,
    onScrollToEnd: fn(),
    outputText: () => "❯ git status",
    modifiers: { ctrl: false, alt: false },
    onModifiersChange: fn(),
    onKey: fn(),
    onNew: fn(),
    onRename: fn(),
    onClose: fn(),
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
} satisfies Meta<typeof TerminalScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

function Held(args: TerminalScreenProps) {
  const [sheet, onSheetChange] = useSheets(args.sheet, args.onSheetChange);
  const [modifiers, setModifiers] = useState(args.modifiers);
  return (
    <TerminalScreen
      {...args}
      sheet={sheet}
      onSheetChange={onSheetChange}
      modifiers={modifiers}
      onModifiersChange={(next) => {
        setModifiers(next);
        args.onModifiersChange(next);
      }}
    />
  );
}

export const Keys: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const keys = within(canvas.getByRole("toolbar", { name: "Terminal keys" }));
    await userEvent.click(keys.getByRole("button", { name: "Esc" }));
    await expect(args.onKey).toHaveBeenLastCalledWith("escape");
    await userEvent.click(keys.getByRole("button", { name: "Up" }));
    await expect(args.onKey).toHaveBeenLastCalledWith("up");
    const ctrl = keys.getByRole("button", { name: "Ctrl" });
    await userEvent.click(ctrl);
    await expect(ctrl).toHaveAttribute("aria-pressed", "true");
    await expect(args.onModifiersChange).toHaveBeenLastCalledWith({
      ctrl: true,
      alt: false,
    });
    await expect(
      canvas.queryByRole("button", { name: "Go to the end" }),
    ).toBeNull();
  },
};

export const Menu: Story = {
  args: { isBusy: true, title: "Server", name: "Server", isAtEnd: false },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByLabelText("Running")).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Go to the end" }),
    );
    await expect(args.onScrollToEnd).toHaveBeenCalled();
    await userEvent.click(canvas.getByRole("button", { name: "New terminal" }));
    await expect(args.onNew).toHaveBeenCalled();

    const open = async () => {
      await userEvent.click(
        canvas.getByRole("button", { name: "Terminal options" }),
      );
      return within(await screen.findByRole("dialog", { name: "Server" }));
    };
    let menu = await open();
    await userEvent.click(menu.getByRole("option", { name: "Copy output" }));
    await expect(copyText).toHaveBeenCalledWith("❯ git status");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    menu = await open();
    await userEvent.click(
      menu.getByRole("option", { name: "Use automatic title" }),
    );
    await expect(args.onRename).toHaveBeenLastCalledWith(null);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    menu = await open();
    await userEvent.click(
      menu.getByRole("option", { name: "Rename terminal…" }),
    );
    const form = within(
      await screen.findByRole("dialog", { name: "Rename terminal" }),
    );
    const name = form.getByRole("textbox", { name: "Name" });
    await expect(name).toHaveValue("Server");
    await userEvent.clear(name);
    await userEvent.type(name, "Logs{Enter}");
    await expect(args.onRename).toHaveBeenLastCalledWith("Logs");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    menu = await open();
    await userEvent.click(menu.getByRole("option", { name: "Close terminal" }));
    await expect(args.onClose).toHaveBeenCalled();
  },
};

export const ReadOnly: Story = {
  args: {
    cannotUse:
      "This phone can only read. Give it Read & write on studio-laptop, in Settings > Connectivity.",
  },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("toolbar")).toBeNull();
    await expect(canvas.queryByRole("button", { name: /terminal/ })).toBeNull();
    await expect(
      canvas.getAllByText("This phone can only read")[0],
    ).toBeVisible();
  },
};
