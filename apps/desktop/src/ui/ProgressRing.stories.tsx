import type { Meta, StoryObj } from "@storybook/react-vite";
import ProgressRing from "./ProgressRing";

const meta = {
  title: "UI/ProgressRing",
  component: ProgressRing,
  args: { value: 62, label: "Context used" },
} satisfies Meta<typeof ProgressRing>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Empty: Story = { args: { value: 0 } };
export const Warning: Story = { args: { value: 80, variant: "warning" } };
export const Full: Story = { args: { value: 100, variant: "error" } };
export const Large: Story = { args: { value: 40, size: 48 } };
