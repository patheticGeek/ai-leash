import { findCharacter } from "@ai-leash/core/workspace";
import logoUrl from "@ai-leash/theme/logo.svg";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import { CharacterThemeContext } from "../primitives/characterTheme";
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
      link: { label: "Thread settings", onFollow: fn() },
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
    await expect(args.hint?.link?.onFollow).toHaveBeenCalled();
  },
};

// Some of the desktop app's hints (its `newThreadHints.ts`), the longest ones
// included: one or two short lines at normal width.
export const Hints: Story = {
  render: (args) => (
    <VStack gap={10}>
      {[
        {
          text: "Each thread can use a different agent, and an agent can start sub-agents on another one: a strong model to plan, a cheaper one for simple work.",
          link: { label: "Agent defaults", onFollow: fn() },
        },
        {
          text: "Plan work on the project's board. Each task you start gets its own thread and git worktree.",
          link: { label: "Open the board", onFollow: fn() },
        },
        {
          text: "Need context from another thread? Drag it into the message box, or type @ to find it.",
          link: { label: "Find a thread", onFollow: fn() },
        },
        {
          text: "Want to see it before it's built? Ask for a mockup and it runs right here in the thread.",
          link: { label: "Try a mockup", onFollow: fn() },
        },
        {
          text: "Set a permission level per thread type in Settings > Agents: Ask first, Auto-review or Full access. Sub-agents run at their thread's level.",
          link: { label: "Agent defaults", onFollow: fn() },
        },
      ].map((hint) => (
        <NewThreadHero key={hint.text} {...args} hint={hint} />
      ))}
    </VStack>
  ),
};

// A tip with nowhere to go has no link.
export const HintWithoutLink: Story = {
  args: {
    hint: {
      text: "In the message box, type / for commands, @ for files and threads, and : for an emoji.",
    },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/type \/ for commands/)).toBeInTheDocument();
    await expect(canvas.queryByText("Thread settings")).toBeNull();
  },
};

// A character theme: its artwork, name and headline, its greeting over the
// hint.
export const WithCharacter: Story = {
  render: (args) => (
    <CharacterThemeContext
      value={{ character: findCharacter("kuromi") ?? null, artwork: logoUrl }}
    >
      <NewThreadHero {...args} />
    </CharacterThemeContext>
  ),
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("Kuromi · New thread in"),
    ).toBeInTheDocument();
    await expect(
      canvas.getByRole("heading", { name: "Ready to shake things up?" }),
    ).toBeInTheDocument();
    await expect(
      canvas.getByText("Pick a task and make it your own."),
    ).toBeInTheDocument();
    await expect(canvas.getByText("Thread settings")).toBeInTheDocument();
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
