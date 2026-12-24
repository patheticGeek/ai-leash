import { Button } from "@astryxdesign/core/Button";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen } from "storybook/test";
import { useConnectRequestToast } from "./toasts";

function Demo({ onShow }: { onShow: () => void }) {
  const showToast = useConnectRequestToast();
  return (
    <Button
      label="Ask"
      onClick={() =>
        showToast({ id: "r", name: "Pixel 9", address: "192.168.1.30" }, onShow)
      }
    />
  );
}

const meta = {
  title: "Panels/Toasts",
  component: Demo,
  args: { onShow: fn() },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ConnectRequest: Story = {
  play: async ({ args, userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    const show = await screen.findByRole("button", { name: "Show" });
    await expect(
      screen.getAllByText("Pixel 9 is trying to connect").length,
    ).toBeGreaterThan(0);
    show.focus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onShow).toHaveBeenCalledOnce();
  },
};
