import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn } from "storybook/test";
import { EPICS } from "../board/boardFixture";
import { NewTaskScreen } from "./NewTaskScreen";
import { connection, phone, picks } from "./storyFixtures";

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
      startsNow: false,
    },
    onChange: fn(),
    epics: EPICS,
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

// The app keeps the draft.
function Held(args: Parameters<typeof NewTaskScreen>[0]) {
  const [draft, setDraft] = useState(args.draft);
  return (
    <NewTaskScreen
      {...args}
      draft={draft}
      onChange={(changes) => {
        setDraft({ ...draft, ...changes });
        args.onChange(changes);
      }}
    />
  );
}

// Only its title is needed.
export const Empty: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const create = canvas.getByRole("button", { name: "Create" });
    await expect(create).toHaveAttribute("aria-disabled", "true");
    const title = canvas.getByRole("textbox", { name: "Title" });
    await expect(title).toHaveFocus();
    await userEvent.type(title, "Add a passkey");
    await userEvent.click(
      canvas.getByRole("switch", { name: "Start it right away" }),
    );
    await expect(args.onChange).toHaveBeenLastCalledWith({ startsNow: true });
    await userEvent.click(create);
    await expect(args.onCreate).toHaveBeenCalledTimes(1);
    await userEvent.click(canvas.getAllByText("Opus")[0]);
    await expect(args.onSheetChange).toHaveBeenCalledWith("models");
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
