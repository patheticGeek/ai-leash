import type { Meta, StoryObj } from "@storybook/react-vite";
import { CircleAlert, ListPlus, MessageSquareText } from "lucide-react";
import { useState } from "react";
import { expect, fn } from "storybook/test";
import { attachment } from "../thread/storyFixtures";
import { MessageBox, type MessageBoxProps } from "./MessageBox";
import { options, phone } from "./storyFixtures";

const meta = {
  title: "Mobile/MessageBox",
  component: MessageBox,
  args: {
    value: "",
    onChange: fn(),
    onSend: fn(),
    onStop: fn(),
    isRunning: false,
    options,
    onOpenOptions: fn(),
    onOpenPermission: fn(),
    onAttach: fn(),
    attachments: [],
    uploads: [],
    onCancelUpload: fn(),
    onRemoveAttachment: fn(),
    strip: [],
    onOpenStrip: fn(),
    onMentionQuery: fn(),
    mentions: { files: [], threads: [] },
  },
  decorators: [phone],
  render: (args) => <Held {...args} />,
} satisfies Meta<typeof MessageBox>;

export default meta;
type Story = StoryObj<typeof meta>;

function Held(props: MessageBoxProps) {
  const [value, setValue] = useState(props.value);
  return (
    <MessageBox
      {...props}
      value={value}
      onChange={(next) => {
        props.onChange(next);
        setValue(next);
      }}
    />
  );
}

const CHIP = "Opus · High. Message options";
const PERMISSION = "Permission: Auto-review";

// The text over one row of buttons, whoever answers.
export const AtRest: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getAllByRole("button").map((b) => b.getAttribute("aria-label")),
    ).toEqual(["Attach", CHIP, PERMISSION, "Send"]);
    const chip = canvas.getByRole("button", { name: CHIP });
    await expect(chip).toHaveTextContent(/^Opus · High$/);
    await userEvent.click(chip);
    await expect(args.onOpenOptions).toHaveBeenCalled();
    const permission = canvas.getByRole("button", { name: PERMISSION });
    await expect(permission).toHaveTextContent(/^Auto-review$/);
    await userEvent.click(permission);
    await expect(args.onOpenPermission).toHaveBeenCalled();
    await userEvent.click(canvas.getByRole("button", { name: "Attach" }));
    await expect(args.onAttach).toHaveBeenCalled();
    await expect(canvas.getByRole("textbox")).toHaveAttribute(
      "placeholder",
      "Ask the agent, @ for files/threads, / for commands, ! for shell",
    );
  },
};

// In amber, as on the desktop.
export const FullAccess: Story = {
  args: { options: { ...options, permission: "full_access" } },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("button", { name: "Permission: Full access" }),
    ).toBeVisible();
  },
};

// An agent's own modes are in the permission's place. A long one is cut.
export const AnAgentsMode: Story = {
  args: {
    options: {
      ...options,
      permission: "full_access",
      mode: {
        value: "bypass",
        options: [{ value: "bypass", name: "Bypass every permission" }],
      },
    },
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("button", { name: "Mode: Bypass every permission" }),
    ).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: /^Permission/ }),
    ).toBeNull();
  },
};

// A new thread that's on its way: what it starts with is settled.
export const Sending: Story = {
  args: { isSending: true },
  play: async ({ args, canvas, userEvent }) => {
    const button = canvas.getByRole("button", { name: PERMISSION });
    await expect(button).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(button);
    await expect(args.onOpenPermission).not.toHaveBeenCalled();
  },
};

// It's cut before the permission is, and never takes a second line.
export const LongModelName: Story = {
  args: {
    options: {
      ...options,
      modelName: "A model with a name that no phone has room for",
    },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/^A model with a name/)).toBeVisible();
    await expect(canvas.getByText("Auto-review")).toBeVisible();
  },
};

// Stop is where Send was. Queue comes with something to queue, and leaves the
// permission's icon where its name has no room.
export const WhileRunning: Story = {
  args: { isRunning: true },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.queryByRole("button", { name: "Send" })).toBeNull();
    await expect(canvas.queryByRole("button", { name: "Queue" })).toBeNull();
    await userEvent.type(canvas.getByRole("textbox"), "And the docs");
    const queue = canvas.getByRole("button", { name: "Queue" });
    await expect(canvas.getByRole("button", { name: "Stop" })).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: PERMISSION }),
    ).toBeVisible();
    await userEvent.click(queue);
    await expect(args.onSend).toHaveBeenCalled();
    await expect(args.onStop).not.toHaveBeenCalled();
  },
};

// Two halve a row, and a third has one of its own.
export const WithStrip: Story = {
  args: {
    strip: [
      {
        id: "error",
        icon: CircleAlert,
        iconColor: "error",
        label: "The agent stopped",
      },
      { id: "queue", icon: ListPlus, label: "2 queued", detail: "Run it" },
      { id: "review", icon: MessageSquareText, label: "3 comments" },
    ],
  },
  play: async ({ args, canvas, userEvent }) => {
    // Half a row has no room for more than the count.
    await expect(canvas.queryByText("Run it")).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "2 queued" }));
    await expect(args.onOpenStrip).toHaveBeenLastCalledWith("queue");
    await userEvent.click(canvas.getByRole("button", { name: "3 comments" }));
    await expect(args.onOpenStrip).toHaveBeenLastCalledWith("review");
  },
};

export const WithFiles: Story = {
  args: {
    attachments: [attachment({ kind: "image", name: "before.png" })],
    uploads: [{ key: "a", name: "photo.jpg", progress: 0.4 }],
  },
  play: async ({ args, canvas, userEvent }) => {
    // Nothing sends while one is on its way.
    await expect(canvas.getByRole("button", { name: "Send" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Remove before.png" }),
    );
    await expect(args.onRemoveAttachment).toHaveBeenCalled();
    await userEvent.click(
      canvas.getByRole("button", { name: "Cancel photo.jpg" }),
    );
    await expect(args.onCancelUpload).toHaveBeenCalledWith("a");
  },
};

// It grows as far as it's told to, and scrolls from there.
export const ThreeLines: Story = {
  args: { maxRows: 3, value: Array(8).fill("One more line").join("\n") },
  play: async ({ canvas, userEvent }) => {
    const box = canvas.getByRole("textbox");
    // The tests' page lays nothing out.
    Object.assign(box.style, { lineHeight: "24px", padding: "0px" });
    Object.defineProperty(box, "scrollHeight", { value: 8 * 24 });
    await userEvent.type(box, "!");
    await expect(Number.parseFloat(box.style.height)).toBeLessThan(5 * 24);
    await expect(box.style.overflowY).toBe("auto");
  },
};
