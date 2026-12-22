import type { BackendConfig } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen, waitFor } from "storybook/test";
import { AgentSetup } from "./AgentSetup";
import { AgentsSettings } from "./AgentsSettings";
import { NewThreadsCards, ThreadDefaultsRow } from "./NewThreadsCards";

const BACKENDS: BackendConfig[] = [
  {
    id: "claude",
    label: "Claude Code",
    enabled: true,
    builtin: true,
    kind: "acp",
    launchCommand: "adapter:claude",
  },
  {
    id: "copilot",
    label: "GitHub Copilot",
    enabled: true,
    builtin: true,
    unavailable: "Install the Copilot CLI to use it",
    kind: "acp",
    launchCommand: "adapter:copilot",
  },
  {
    id: "ollama",
    label: "Local Ollama",
    enabled: true,
    kind: "ollama",
    host: "localhost:11434",
    model: "",
  },
];

const CLIS = [
  {
    id: "gemini",
    label: "Gemini CLI",
    command: "gemini --experimental-acp",
    isAdded: false,
  },
];

const meta = {
  title: "Settings/AgentsSettings",
  component: AgentsSettings,
  args: {
    backends: BACKENDS,
    defaultId: "claude",
    onMakeDefault: fn(),
    onSave: fn(async () => {}),
    onDelete: fn(),
    builtins: [
      {
        id: "claude",
        adapter: "adapter:claude",
        adapterName: "AI Leash's Claude adapter",
        optOut: "npx claude-agent-acp",
        optOutName: "the community adapter",
      },
    ],
    keyStorageError: null,
    clis: CLIS,
    onAddCli: fn(async () => {}),
    onDirtyChange: fn(),
    threadDefaults: (
      <NewThreadsCards
        agents={BACKENDS}
        defaultId="claude"
        onMakeDefault={() => {}}
        renderRole={({ kind, title, description }) => (
          <ThreadDefaultsRow
            key={kind}
            title={title}
            description={description}
            isLoading={kind === "taskThread"}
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
      ...BACKENDS[2],
      enabled: false,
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
    await userEvent.keyboard("OpenRouter{Tab}https://openrouter.ai/api/v1");
    await waitFor(() =>
      expect(args.onDirtyChange).toHaveBeenLastCalledWith(true),
    );
    canvas.getByRole("button", { name: "Save" }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "openAiCompatible",
        label: "OpenRouter",
        baseUrl: "https://openrouter.ai/api/v1",
      }),
    );
    await expect(
      await canvas.findByRole("button", { name: "Add OpenAI" }),
    ).toBeInTheDocument();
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
