import type { Meta, StoryObj } from "@storybook/react-vite";
import MeterBar from "./MeterBar";

const meta = {
  title: "UI/MeterBar",
  component: MeterBar,
  args: { value: 62, label: "5-hour limit" },
} satisfies Meta<typeof MeterBar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Empty: Story = { args: { value: 0 } };
export const Warning: Story = { args: { value: 84, variant: "warning" } };
export const Full: Story = { args: { value: 100, variant: "error" } };
// A used-up allowance the agent gave no status (Copilot's premium requests
// while additional usage goes on): a solid accent bar.
export const FullWithoutStatus: Story = { args: { value: 100 } };
export const Thick: Story = { args: { value: 40, thickness: 8 } };
