import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { JsonViewer } from "./json-viewer";

const sample = {
  tool: "run_action",
  args: { name: "build", env: { CI: true }, retries: 3, tags: ["a", "b"] },
  result: null,
  ok: true,
};

const meta = {
  title: "UI/JsonViewer",
  component: JsonViewer,
  args: { data: sample, defaultCollapseDepth: 2 },
  argTypes: {
    defaultCollapseDepth: { control: { type: "number", min: 0, max: 5 } },
  },
} satisfies Meta<typeof JsonViewer>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

// Keyboard: Tab reaches the root's toggle and Enter opens it; the next Tab
// moves on to the first nested object's toggle and Space opens that one.
export const Collapsed: Story = {
  args: { defaultCollapseDepth: 0 },
  play: async ({ canvas, userEvent }) => {
    const root = canvas.getByRole("button", { name: /4 keys/ });
    await userEvent.tab();
    await expect(root).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText('"run_action"')).toBeVisible();

    await userEvent.tab();
    const args = canvas.getByRole("button", { name: /args/ });
    await expect(args).toHaveFocus();
    await userEvent.keyboard(" ");
    await expect(canvas.getByText('"build"')).toBeVisible();
  },
};

export const FullyExpanded: Story = { args: { defaultCollapseDepth: 5 } };
