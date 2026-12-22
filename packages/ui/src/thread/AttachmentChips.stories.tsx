import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, waitFor } from "storybook/test";
import { createStaticUiHost, UiHostProvider } from "../host";
import AttachmentChips, { PendingThumbnail } from "./AttachmentChips";
import { attachment } from "./storyFixtures";

const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const assetUrl = fn((_path: string) => PIXEL);
const host = createStaticUiHost({ assetUrl });

const notes = attachment({ id: "notes" });
const shot = attachment({
  id: "shot",
  kind: "image",
  name: "shot.png",
  mime: "image/png",
  storedPath: "/data/attachments/shot.png",
  width: 1280,
  height: 720,
});

const meta = {
  title: "Thread/AttachmentChips",
  component: AttachmentChips,
  args: { attachments: [shot, notes], onOpenFile: fn() },
  decorators: [
    (Story) => (
      <UiHostProvider host={host}>
        <Story />
      </UiHostProvider>
    ),
  ],
} satisfies Meta<typeof AttachmentChips>;

export default meta;
type Story = StoryObj<typeof meta>;

// The image comes from the host's `assetUrl`; a file's menu opens it or
// shows it in its folder.
export const Sent: Story = {
  play: async ({ args, canvas, canvasElement, userEvent }) => {
    await expect(assetUrl).toHaveBeenCalledWith("/data/attachments/shot.png");
    await userEvent.click(canvas.getByRole("button", { name: /notes\.md/ }));
    const doc = canvasElement.ownerDocument;
    await waitFor(() =>
      expect(doc.activeElement?.closest('[role="menu"]')).not.toBeNull(),
    );
    // The last item, Show in folder.
    await userEvent.keyboard("{End}{Enter}");
    await waitFor(() =>
      expect(args.onOpenFile).toHaveBeenCalledWith("notes", true),
    );
  },
};

// In the composer: each has a remove button.
export const InComposer: Story = {
  args: { onRemove: fn(), isInDrawer: true },
  play: async ({ args, canvas, userEvent }) => {
    const remove = canvas.getAllByRole("button", { name: /remove/i });
    await userEvent.click(remove[remove.length - 1]);
    await expect(args.onRemove).toHaveBeenCalledWith("notes");
  },
};

// Without `onOpenFile` a file is just named.
export const NothingToOpen: Story = {
  args: {
    onOpenFile: undefined,
    attachments: [
      notes,
      attachment({ id: "big", name: "big.log", truncated: true }),
    ],
  },
  play: async ({ canvas }) => {
    await expect(canvas.getAllByText(/notes\.md/)[0]).toBeVisible();
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};

export const Pending: Story = {
  render: () => <PendingThumbnail label="shot.png" />,
};
