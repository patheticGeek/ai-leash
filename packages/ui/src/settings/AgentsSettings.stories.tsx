import type { AgentConfig } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen, waitFor } from "storybook/test";
import { AgentSetup, type SetupCli } from "./AgentSetup";
import { AgentsSettings } from "./AgentsSettings";
import { NewThreadsCards, ThreadDefaultsRow } from "./NewThreadsCards";

const AGENTS: AgentConfig[] = [
  {
    id: "claude",
    name: "Claude Code",
    isEnabled: true,
    builtin: {
      adapterCommand: "adapter:claude",
      adapterName: "AI Leash's Claude adapter",
      vendorCommand: "npx claude-agent-acp",
      vendorName: "the community adapter",
    },
    kind: "acp",
    launchCommand: "adapter:claude",
  },
  {
    id: "copilot",
    name: "GitHub Copilot",
    isEnabled: true,
    builtin: {
      adapterCommand: "adapter:copilot",
      adapterName: "AI Leash's Copilot adapter",
      vendorCommand: "copilot --acp",
      vendorName: "Copilot's own server",
    },
    unavailable: "Install the Copilot CLI to use it",
    kind: "acp",
    launchCommand: "adapter:copilot",
  },
  {
    id: "ollama",
    name: "Local Ollama",
    isEnabled: true,
    kind: "ollama",
    host: "localhost:11434",
  },
];

const CLIS: SetupCli[] = [
  {
    id: "acp-preset-antigravity",
    name: "Antigravity",
    launchCommand: "agy acp",
    isAdded: false,
  },
  {
    id: "ollama-local",
    name: "Local Ollama",
    host: "localhost:11434",
    isAdded: false,
  },
];

const meta = {
  title: "Settings/AgentsSettings",
  component: AgentsSettings,
  args: {
    agents: AGENTS,
    defaultId: "claude",
    onMakeDefault: fn(),
    onSave: fn(async () => {}),
    onDelete: fn(),
    onCheck: fn(async () => ({ isOk: true, message: "Ollama answers." })),
    clis: CLIS,
    onAddCli: fn(async () => {}),
    onDirtyChange: fn(),
    threadDefaults: (
      <NewThreadsCards
        agents={AGENTS}
        defaultId="claude"
        onMakeDefault={() => {}}
        renderRole={({ kind, title, description }) => (
          <ThreadDefaultsRow
            key={kind}
            title={title}
            description={description}
            isLoading={kind === "taskThreads"}
            pickers={<Button size="sm" variant="ghost" label="Default agent" />}
            note="Uses the default agent, with its own default model."
          />
        )}
      />
    ),
  },
} satisfies Meta<typeof AgentsSettings>;

export default meta;
type Story = StoryObj<typeof meta>;

// The list: an agent that can't run says why and can't be turned on; only an
// added one can be deleted.
export const List: Story = {
  play: async ({ canvas, userEvent, args }) => {
    await expect(
      canvas.getByRole("switch", { name: "Turn GitHub Copilot on" }),
    ).toHaveAttribute("aria-disabled", "true");
    await expect(
      canvas.getAllByText("Install the Copilot CLI to use it")[0],
    ).toBeInTheDocument();
    canvas.getByRole("switch", { name: "Turn Local Ollama on" }).focus();
    await userEvent.keyboard(" ");
    await expect(args.onSave).toHaveBeenCalledWith({
      ...AGENTS[2],
      isEnabled: false,
    });
    canvas.getByRole("button", { name: "Local Ollama options" }).focus();
    await userEvent.keyboard("{Enter}");
    const remove = await screen.findByRole("menuitem", { name: "Delete" });
    remove.focus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onDelete).toHaveBeenCalledWith("ollama");
  },
};

// Add OpenAI swaps in its form, reports unsaved input, and Save stores it.
export const AddProvider: Story = {
  play: async ({ canvas, userEvent, args }) => {
    canvas.getByRole("button", { name: "Add OpenAI" }).focus();
    await userEvent.keyboard("{Enter}");
    (await canvas.findByLabelText("Name")).focus();
    await userEvent.keyboard(
      "OpenRouter{Tab}https://openrouter.ai/api/v1{Tab}sk-1",
    );
    await waitFor(() =>
      expect(args.onDirtyChange).toHaveBeenLastCalledWith(true),
    );
    canvas.getByRole("button", { name: "Save" }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "openai_compatible",
        name: "OpenRouter",
        baseUrl: "https://openrouter.ai/api/v1",
      }),
      "sk-1",
    );
    await expect(
      await canvas.findByRole("button", { name: "Add OpenAI" }),
    ).toBeInTheDocument();
  },
};

// Check asks about what's in the form, and what it found goes when the form
// changes.
export const Check: Story = {
  play: async ({ canvas, userEvent, args }) => {
    canvas.getByRole("button", { name: "Add Ollama" }).focus();
    await userEvent.keyboard("{Enter}");
    (await canvas.findByRole("button", { name: "Check" })).focus();
    await userEvent.keyboard("{Enter}");
    await expect(
      await canvas.findByText("Ollama answers."),
    ).toBeInTheDocument();
    await expect(args.onCheck).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "ollama", host: "localhost:11434" }),
      undefined,
    );
    await userEvent.type(canvas.getByLabelText("Host"), "5");
    await expect(canvas.queryByText("Ollama answers.")).not.toBeInTheDocument();
  },
};

export const SaveFails: Story = {
  args: {
    onSave: fn(async () => {
      throw "the settings file is read-only";
    }),
  },
  play: async ({ canvas, userEvent }) => {
    canvas.getByRole("button", { name: "Add Ollama" }).focus();
    await userEvent.keyboard("{Enter}");
    (await canvas.findByRole("button", { name: "Save" })).focus();
    await userEvent.keyboard("{Enter}");
    await expect(
      await canvas.findByText("the settings file is read-only"),
    ).toBeInTheDocument();
  },
};

const addCli = fn();

/** The card the first-run setup and the new-thread screen show. */
export const Setup: Story = {
  render: () => (
    <AgentSetup
      clis={[...CLIS, { ...CLIS[0], id: "other", isAdded: true }]}
      onAddCli={addCli}
      onAdd={() => {}}
    />
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(addCli).toHaveBeenCalledWith(CLIS[0]);
    await expect(
      canvas.getByRole("button", { name: "Added" }),
    ).toBeInTheDocument();
  },
};
