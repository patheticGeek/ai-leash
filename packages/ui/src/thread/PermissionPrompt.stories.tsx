import { Button } from "@astryxdesign/core/Button";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { TextInput } from "@astryxdesign/core/TextInput";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, waitFor } from "storybook/test";
import PermissionPrompt from "./PermissionPrompt";
import { promptScopeProps } from "./promptFocus";
import { shellRequest } from "./storyFixtures";

const editRequest = {
  ...shellRequest,
  id: "ask-edit",
  ownerThreadId: "story",
  threadId: "sub-agent",
  kind: "edit" as const,
  title: "Edit src/app.ts",
  detail: Array.from({ length: 20 }, (_, i) =>
    i % 2 ? `+ const added${i} = ${i};` : `- const removed${i} = ${i};`,
  ).join("\n"),
  reason: "The layout redirects twice.\nThis drops the second one.",
};

const meta = {
  title: "Thread/PermissionPrompt",
  component: PermissionPrompt,
  args: { requests: [shellRequest], onRespond: fn(), onAnswered: fn() },
  decorators: [
    (Story) => (
      <VStack width={560}>
        <Story />
      </VStack>
    ),
  ],
} satisfies Meta<typeof PermissionPrompt>;

export default meta;
type Story = StoryObj<typeof meta>;

// It takes the focus itself. Enter does nothing until it has armed, then
// allows once.
export const ShellCommand: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("Wants to run a command")).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await expect(args.onRespond).not.toHaveBeenCalled();
    await waitFor(async () => {
      await userEvent.keyboard("{Enter}");
      await expect(args.onRespond).toHaveBeenCalledWith(true, "ask-shell");
    });
    await expect(args.onAnswered).toHaveBeenCalled();
  },
};

export const LongEditFromSubAgent: Story = {
  args: { requests: [editRequest] },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText("from a sub-agent")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: /Show all/ }));
    await expect(canvas.queryByRole("button", { name: /Show all/ })).toBeNull();
  },
};

// The keys work anywhere in the prompt's thread, but not from a field, nor
// from another part of the window, which also keeps its focus.
export const FocusElsewhere: Story = {
  decorators: [
    (Story) => (
      <HStack gap={4}>
        <VStack gap={2} {...promptScopeProps}>
          <Button label="Message" />
          <TextInput label="Notes" value="" onChange={() => {}} />
          <Story />
        </VStack>
        <Button label="File" />
      </HStack>
    ),
  ],
  play: async ({ args, canvas, userEvent }) => {
    canvas.getByRole("button", { name: "File" }).focus();
    // Past the moment a new prompt ignores its keys.
    await new Promise((resolve) => setTimeout(resolve, 500));
    await userEvent.keyboard("1{Escape}");
    canvas.getByRole("textbox").focus();
    await userEvent.keyboard("1{Escape}");
    await expect(args.onRespond).not.toHaveBeenCalled();
    canvas.getByRole("button", { name: "Message" }).focus();
    await userEvent.keyboard("1");
    await expect(args.onRespond).toHaveBeenCalledWith(true, "ask-shell");
  },
};

const siteRequest = {
  ...shellRequest,
  id: "ask-site",
  kind: "site" as const,
  title: "Open developer.mozilla.org",
  detail: "https://developer.mozilla.org/en-US/docs/Web/CSS/gap",
  canAlwaysAllow: true,
};

// A site can be allowed for good, where the app can pass that on.
export const Site: Story = {
  args: { requests: [siteRequest], onAlwaysAllow: fn() },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("Wants to open a website")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: /Always allow/ }));
    await expect(args.onAlwaysAllow).toHaveBeenCalledWith("ask-site");
    await waitFor(async () => {
      await userEvent.keyboard("2");
      await expect(args.onAlwaysAllow).toHaveBeenCalledTimes(2);
    });
    await expect(args.onRespond).not.toHaveBeenCalled();
    await userEvent.keyboard("3");
    await expect(args.onRespond).toHaveBeenCalledWith(false, "ask-site");
  },
};

export const SiteWithoutAlways: Story = {
  args: { requests: [siteRequest] },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("button", { name: /Always/ })).toBeNull();
  },
};

// `]` steps to the second; Escape denies the one on screen.
export const Several: Story = {
  args: { requests: [shellRequest, editRequest] },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.keyboard("]");
    await expect(canvas.getByText("Wants to edit a file")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect(args.onRespond).toHaveBeenCalledWith(false, "ask-edit");
    await expect(args.onAnswered).not.toHaveBeenCalled();
  },
};
