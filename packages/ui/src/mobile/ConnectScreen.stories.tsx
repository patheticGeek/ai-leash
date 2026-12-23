import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import { ConnectScreen } from "./ConnectScreen";
import { phone } from "./storyFixtures";

const meta = {
  title: "Mobile/ConnectScreen",
  component: ConnectScreen,
  args: { found: [], onConnect: fn(), onTryDemo: fn() },
  decorators: [phone],
} satisfies Meta<typeof ConnectScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

// Enter connects, once the address has its port.
export const FirstTime: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const address = canvas.getByLabelText(/Address/);
    await userEvent.type(address, "192.168.1.20{Enter}");
    await expect(canvas.getAllByText(/Add the port/)[0]).toBeVisible();
    await expect(args.onConnect).not.toHaveBeenCalled();
    await userEvent.type(address, ":4000");
    await userEvent.type(canvas.getByLabelText(/Pairing code/), "1234{Enter}");
    await expect(args.onConnect).toHaveBeenCalledWith(
      "192.168.1.20:4000",
      "1234",
    );
    await userEvent.click(canvas.getByRole("button", { name: "Try the demo" }));
    await expect(args.onTryDemo).toHaveBeenCalled();
  },
};

// Picking a computer fills in its address and goes on to the code.
export const Found: Story = {
  args: {
    found: [
      { name: "attic-server", address: "192.168.1.7:38112" },
      { name: "studio-laptop", address: "192.168.1.20:41234" },
    ],
  },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(canvas.getByLabelText(/Address/)).toHaveValue(
      "192.168.1.20:41234",
    );
    await expect(canvas.getByLabelText(/Pairing code/)).toHaveFocus();
    await userEvent.keyboard("482913{Enter}");
    await expect(args.onConnect).toHaveBeenCalledWith(
      "192.168.1.20:41234",
      "482913",
    );
  },
};

export const NotAllowed: Story = {
  args: { onAllowSearch: fn() },
  play: async ({ args, userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(args.onAllowSearch).toHaveBeenCalled();
  },
};

export const Refused: Story = {
  args: {
    initialAddress: "192.168.1.20:4000",
    error: "This phone isn't paired with studio-laptop",
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/isn't paired/)).toBeVisible();
    await expect(canvas.getByLabelText(/Address/)).toHaveValue(
      "192.168.1.20:4000",
    );
  },
};
