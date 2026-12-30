import type { Action } from "@ai-leash/core/types";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen, waitFor, within } from "storybook/test";
import { ActionsScreen, type ActionsScreenProps } from "./ActionsScreen";
import { connection, phone, rowOf, useSheets } from "./storyFixtures";

const run = (status: "running" | "exited" | "stopped", exitCode?: number) => ({
  terminalId: `run-${status}`,
  status,
  exitCode,
  startedAt: 1,
});
const actions: Action[] = [
  { id: "dev", name: "dev", command: "pnpm dev", run: run("running") },
  {
    id: "test",
    name: "test",
    command: "pnpm test --run",
    run: run("exited", 1),
  },
  { id: "lint", name: "lint", command: "pnpm lint" },
];

const meta = {
  title: "Mobile/ActionsScreen",
  component: ActionsScreen,
  args: {
    connection,
    subtitle: "Fix the login redirect loop",
    actions,
    error: null,
    onReload: fn(),
    onOpenOutput: fn(),
    onToggle: fn(),
    onSave: fn(async () => {}),
    onDelete: fn(),
    sheet: null,
    onSheetChange: fn(),
    onBack: fn(),
    onRetry: fn(),
    onConnect: fn(),
  },
  decorators: [phone],
  render: Held,
} satisfies Meta<typeof ActionsScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

// The app keeps which sheet is open.
function Held(args: ActionsScreenProps) {
  const [sheet, onSheetChange] = useSheets(args.sheet, args.onSheetChange);
  return (
    <ActionsScreen {...args} sheet={sheet} onSheetChange={onSheetChange} />
  );
}

const sheetOf = async (name: string) =>
  within(await screen.findByRole("dialog", { name }));

export const Rows: Story = {
  play: async ({ args, canvas, userEvent }) => {
    // One tab stop, as every list is: the arrows go from row to row.
    const dev = rowOf(canvas, "dev, Running");
    dev.focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect(rowOf(canvas, "test, Exited 1")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onOpenOutput).toHaveBeenLastCalledWith(actions[1]);
    await expect(canvas.getByText("pnpm test --run")).toBeVisible();

    await userEvent.click(
      within(rowOf(canvas, "dev, Running")).getByRole("button", {
        name: "Stop action",
      }),
    );
    await expect(args.onToggle).toHaveBeenLastCalledWith(actions[0]);
    await userEvent.click(
      within(rowOf(canvas, "lint, Not started")).getByRole("button", {
        name: "Run action",
      }),
    );
    await expect(args.onToggle).toHaveBeenLastCalledWith(actions[2]);
    // Not the row's own too.
    await expect(args.onOpenOutput).toHaveBeenCalledTimes(1);
  },
};

export const Menu: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "lint options" }));
    const menu = await sheetOf("lint");
    await expect(
      menu.getByRole("option", { name: "Run action" }),
    ).toBeVisible();
    await userEvent.click(menu.getByRole("option", { name: "Show output" }));
    await expect(args.onOpenOutput).toHaveBeenLastCalledWith(actions[2]);
    await userEvent.click(menu.getByRole("option", { name: "Delete" }));
    await expect(args.onDelete).toHaveBeenLastCalledWith(actions[2]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
};

export const Editing: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "dev options" }));
    await userEvent.click(
      (await sheetOf("dev")).getByRole("option", { name: "Edit" }),
    );
    const form = await sheetOf("Edit action");
    const command = form.getByRole("textbox", { name: "Command" });
    await expect(command).toHaveValue("pnpm dev");
    await userEvent.clear(command);
    await userEvent.type(command, "pnpm dev --host{Enter}");
    await expect(args.onSave).toHaveBeenCalledWith(
      "dev",
      "dev",
      "pnpm dev --host",
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
};

export const Adding: Story = {
  args: { actions: [] },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("No actions")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Add action" }));
    const form = await sheetOf("Add action");
    await expect(form.getByRole("button", { name: "Add" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await userEvent.type(form.getByRole("textbox", { name: "Name" }), "build");
    await userEvent.type(
      form.getByRole("textbox", { name: "Command" }),
      "pnpm build",
    );
    await userEvent.click(form.getByRole("button", { name: "Add" }));
    await expect(args.onSave).toHaveBeenCalledWith(null, "build", "pnpm build");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
};

// What was typed stays when it can't be saved.
export const NotSaved: Story = {
  args: {
    actions: [],
    onSave: fn(async () => {
      throw new Error("The file has a mistake in it.");
    }),
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Add action" }));
    const form = await sheetOf("Add action");
    const name = form.getByRole("textbox", { name: "Name" });
    await userEvent.type(name, "build");
    await userEvent.type(
      form.getByRole("textbox", { name: "Command" }),
      "pnpm build{Enter}",
    );
    await expect(name).toHaveValue("build");
  },
};

export const ReadOnly: Story = {
  args: {
    cannotChange:
      "This phone can only read. Give it Read & write on studio-laptop, in Settings > Connectivity.",
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.queryByRole("button", { name: /action/ })).toBeNull();
    await expect(canvas.queryByRole("button", { name: /options/ })).toBeNull();
    await userEvent.click(canvas.getByText("pnpm lint"));
    await expect(args.onOpenOutput).toHaveBeenLastCalledWith(actions[2]);
    await userEvent.click(canvas.getAllByText("This phone can only read")[0]);
    await expect(
      (await sheetOf("This phone can only read")).getByText(
        /Settings > Connectivity/,
      ),
    ).toBeVisible();
  },
};

export const ComputerTooOld: Story = {
  args: {
    actions: undefined,
    cannotOpen:
      "Update AI Leash on studio-laptop to see its Actions from here.",
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No actions to show")).toBeVisible();
  },
};

export const NotLoaded: Story = {
  args: { actions: undefined, error: "No such folder" },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("No such folder")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.onReload).toHaveBeenCalled();
  },
};

export const Loading: Story = { args: { actions: undefined } };
