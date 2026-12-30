import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, within } from "storybook/test";
import { EPICS } from "../board/boardFixture";
import { NewTaskScreen } from "./NewTaskScreen";
import { connection, phone, picks, rowOf, useSheets } from "./storyFixtures";

const meta = {
  title: "Mobile/NewTaskScreen",
  component: NewTaskScreen,
  args: {
    connection,
    projectName: "studio",
    draft: {
      title: "",
      description: "",
      status: "todo",
      priority: null,
      size: null,
      epicId: null,
      label: "",
      issueUrl: "",
      pullRequestUrl: "",
      startsNow: false,
    },
    onChange: fn(),
    epics: EPICS,
    isSharedCheckout: false,
    picks,
    isCreating: false,
    error: null,
    onDismissError: fn(),
    onCreate: fn(),
    sheet: null,
    onSheetChange: fn(),
    onBack: fn(),
    onRetry: fn(),
    onConnect: fn(),
  },
  decorators: [phone],
  render: Held,
} satisfies Meta<typeof NewTaskScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

// The app keeps the draft and which sheet is open.
function Held(args: Parameters<typeof NewTaskScreen>[0]) {
  const [draft, setDraft] = useState(args.draft);
  const [sheet, setSheet] = useSheets(args.sheet, args.onSheetChange);
  return (
    <NewTaskScreen
      {...args}
      draft={draft}
      onChange={(changes) => {
        setDraft({ ...draft, ...changes });
        args.onChange(changes);
      }}
      sheet={sheet}
      onSheetChange={setSheet}
    />
  );
}

// Only its title is needed.
export const Empty: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const create = canvas.getByRole("button", { name: "Create task" });
    await expect(create).toHaveAttribute("aria-disabled", "true");
    const title = canvas.getByRole("textbox", { name: "Title" });
    await expect(title).toHaveFocus();
    await expect(title).toHaveAttribute("placeholder", "Task title");
    await expect(
      canvas.getByPlaceholderText(
        /This becomes the first message in the task's thread\.$/,
      ),
    ).toBeVisible();
    // In the desktop dialog's order.
    await expect(
      canvas.getAllByRole("heading").map((h) => h.textContent),
    ).toEqual(["Description", "ID and links", "Task thread", "Checkout"]);
    await expect(
      canvas.getByText(/^Unset values use Settings > Threads/),
    ).toBeVisible();
    await expect(canvas.getAllByText("Created on start")).toHaveLength(2);
    await userEvent.type(title, "Add a passkey");
    await userEvent.click(
      canvas.getByRole("switch", { name: "Start it right away" }),
    );
    await expect(args.onChange).toHaveBeenLastCalledWith({ startsNow: true });
    await userEvent.click(create);
    await expect(args.onCreate).toHaveBeenCalledTimes(1);
    await userEvent.click(canvas.getByRole("option", { name: /^Model/ }));
    await expect(args.onSheetChange).toHaveBeenCalledWith("models");
  },
};

export const PickingFields: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(rowOf(canvas, "Epic: None"));
    const sheet = within(await screen.findByRole("dialog", { name: "Epic" }));
    await userEvent.click(
      sheet.getByRole("option", { name: "Keyboard everywhere" }),
    );
    await expect(args.onChange).toHaveBeenCalledWith({ epicId: "e2" });
    await expect(rowOf(canvas, "Epic: Keyboard everywhere")).toBeVisible();
  },
};

// Without git its tasks have no worktrees of their own.
export const WithoutGit: Story = {
  args: { isSharedCheckout: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("None — shares the project's")).toBeVisible();
    await expect(canvas.queryByText("Branch")).toBeNull();
  },
};

export const NotCreated: Story = {
  args: {
    draft: { ...meta.args.draft, title: "Add a passkey" },
    error: "The computer didn't answer. It may be on the board all the same.",
  },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: /dismiss|close/i }),
    );
    await expect(args.onDismissError).toHaveBeenCalled();
  },
};

// One that's tracked elsewhere. A link that isn't one says so.
export const WithLinks: Story = {
  args: { draft: { ...meta.args.draft, title: "Add a passkey" } },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.type(canvas.getByRole("textbox", { name: "ID" }), "WEB-7");
    await expect(args.onChange).toHaveBeenLastCalledWith({ label: "WEB-7" });
    const issue = canvas.getByRole("textbox", { name: "Issue" });
    await userEvent.type(issue, "WEB-7");
    const create = canvas.getByRole("button", { name: "Create task" });
    await expect(create).toHaveAttribute("aria-disabled", "true");
    await userEvent.clear(issue);
    await userEvent.type(issue, "https://tracker.example.com/WEB-7");
    await expect(create).not.toHaveAttribute("aria-disabled", "true");
  },
};

export const OlderComputer: Story = {
  args: { hasNoLinks: true },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("textbox", { name: "ID" })).toBeNull();
  },
};
