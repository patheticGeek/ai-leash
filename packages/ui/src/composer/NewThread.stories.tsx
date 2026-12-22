import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import NewThreadHero from "./NewThreadHero";
import StartsWithRow from "./StartsWithRow";

const context = {
  agentsMd: ["AGENTS.md", "apps/desktop/AGENTS.md"],
  globalMemory: true,
  projectMemory: false,
  skills: 1,
  actions: 3,
};

const meta = {
  title: "Composer/NewThread",
  component: NewThreadHero,
  args: {
    projectRoot: "/home/me/website",
    recentProjects: [{ path: "/home/me/api", name: "api" }],
    onSelectProject: fn(),
    onAddProject: fn(),
    hint: {
      text: "Finished turns fold into one row.",
      linkLabel: "Thread settings",
      onFollow: fn(),
    },
  },
} satisfies Meta<typeof NewThreadHero>;

export default meta;
type Story = StoryObj<typeof meta>;

// The open project is offered though it isn't among the recent ones.
export const Hero: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("combobox", { name: "Project" }));
    await expect(
      await canvas.findByRole("option", { name: /website/ }),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Home}{Enter}");
    await expect(args.onSelectProject).toHaveBeenCalledWith(null);
    await userEvent.click(canvas.getByText("Thread settings"));
    await expect(args.hint?.onFollow).toHaveBeenCalled();
  },
};

// Nothing to run yet: what to do first, instead of a hint.
export const Setup: Story = {
  args: { setup: <Text>Add an agent</Text> },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Add an agent")).toBeInTheDocument();
    await expect(canvas.queryByText("Thread settings")).toBeNull();
  },
};

// A native agent gets all of it, an external agent only the lists.
export const StartsWith: Story = {
  render: () => (
    <VStack gap={6}>
      <StartsWithRow context={context} acpAgentLabel={null} />
      <StartsWithRow context={context} acpAgentLabel="Claude Code" />
    </VStack>
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getAllByText("AGENTS.md")).toHaveLength(1);
    await expect(canvas.getAllByText("1 skill")).toHaveLength(2);
    await expect(canvas.getAllByText("3 actions")).toHaveLength(2);
  },
};
