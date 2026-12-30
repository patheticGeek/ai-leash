import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, waitFor } from "storybook/test";
import { efforts, models } from "./composerFixtures";
import EffortPickerPopover from "./EffortPickerPopover";
import ModelPickerPopover from "./ModelPickerPopover";
import PermissionModePopover from "./PermissionModePopover";
import { PERMISSION_LEVEL_OPTIONS } from "./permissionModes";

// The three pickers on their own, as settings and the task dialog show them.
function Pickers({ query }: { query?: string }) {
  const [model, setModel] = useState("claude:sonnet");
  const [effort, setEffort] = useState("medium");
  const [mode, setMode] = useState("ask-first");
  const [isModelOpen, setIsModelOpen] = useState(false);
  const [isModeOpen, setIsModeOpen] = useState(false);
  return (
    <HStack gap={1} vAlign="center">
      <ModelPickerPopover
        options={models}
        activeKey={model}
        onSelect={setModel}
        triggerLabel={models.find((m) => m.key === model)?.label ?? model}
        open={isModelOpen}
        onOpenChange={setIsModelOpen}
        query={query}
      />
      <EffortPickerPopover
        options={efforts}
        value={effort}
        onSelect={setEffort}
      />
      <PermissionModePopover
        options={PERMISSION_LEVEL_OPTIONS}
        value={mode}
        onSelect={setMode}
        warn={mode === "full-access"}
        open={isModeOpen}
        onOpenChange={setIsModeOpen}
      />
      <Text>{`Picked: ${model}, ${effort}, ${mode}`}</Text>
    </HStack>
  );
}

const meta = {
  title: "Composer/Pickers",
  component: Pickers,
} satisfies Meta<typeof Pickers>;

export default meta;
type Story = StoryObj<typeof meta>;

// The model picker's keys act from its search box: ↓ and Enter pick.
export const Model: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Sonnet" }));
    const search = await canvas.findByRole("combobox", {
      name: "Search models",
    });
    await waitFor(() => expect(search).toHaveFocus());
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(
      canvas.getByText("Picked: claude:opus, medium, ask-first"),
    ).toBeInTheDocument();
  },
};

// A script's `query` searches as typing does, and the user can pick from it.
export const ScriptedModelQuery: Story = {
  args: { query: "qwen" },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Sonnet" }));
    const search = await canvas.findByRole("combobox", {
      name: "Search models",
    });
    await waitFor(() => expect(search).toHaveValue("qwen"));
    await waitFor(() => expect(search).toHaveFocus());
    await userEvent.keyboard("{Enter}");
    await expect(
      canvas.getByText("Picked: ollama:qwen, medium, ask-first"),
    ).toBeInTheDocument();
  },
};

export const EffortAndPermission: Story = {
  play: async ({ canvas, userEvent }) => {
    const inMenu = () =>
      waitFor(() =>
        expect(document.activeElement?.closest('[role="menu"]')).not.toBeNull(),
      );
    canvas.getByRole("button", { name: "Medium" }).focus();
    await userEvent.keyboard("{Enter}");
    await inMenu();
    await userEvent.keyboard("{End}{Enter}");
    const permission = canvas.getByRole("button", { name: "Ask first" });
    permission.focus();
    await userEvent.keyboard("{Enter}");
    await inMenu();
    await userEvent.keyboard("{End}{Enter}");
    await waitFor(() =>
      expect(
        canvas.getByText("Picked: claude:sonnet, high, full-access"),
      ).toBeInTheDocument(),
    );
  },
};
