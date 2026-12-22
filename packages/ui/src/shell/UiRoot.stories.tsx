import { Button } from "@astryxdesign/core/Button";
import { useToast } from "@astryxdesign/core/Toast";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen } from "storybook/test";
import { createStaticUiHost, useUiHost } from "../host";
import { UiRoot } from "./UiRoot";

const copyText = fn(async () => {});
const host = createStaticUiHost({ copyText });

function App() {
  const { copyText } = useUiHost();
  const showToast = useToast();
  return (
    <Button
      label="Copy"
      onClick={() => {
        void copyText("hello");
        showToast({ body: "Copied it" });
      }}
    />
  );
}

const meta = {
  title: "Shell/UiRoot",
  component: UiRoot,
  args: { host, children: <App /> },
} satisfies Meta<typeof UiRoot>;

export default meta;
type Story = StoryObj<typeof meta>;

// What's inside reaches the app's host, and a toast has somewhere to land.
export const Default: Story = {
  play: async ({ userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(copyText).toHaveBeenCalledWith("hello");
    await expect(
      (await screen.findAllByText("Copied it")).length,
    ).toBeGreaterThan(0);
  },
};
