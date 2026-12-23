import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/Stack";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Bug } from "lucide-react";
import { useState } from "react";
import { expect, fn, screen, waitFor } from "storybook/test";
import { SettingsCard, SettingsRow } from "./SettingsCard";
import { SettingsDialog } from "./SettingsDialog";
import type { PanelId } from "./settingsCatalog";

// Stands in for a panel: one row, and a switch that marks it unsaved.
function FakePanel({
  panel,
  onDirtyChange,
}: {
  panel: PanelId;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [isDirty, setIsDirty] = useState(false);
  return (
    <SettingsCard title={`The ${panel} card`}>
      <SettingsRow
        title="Unsaved input"
        icon={Bug}
        control={
          <Switch
            label="Unsaved input"
            isLabelHidden
            value={isDirty}
            onChange={(value) => {
              setIsDirty(value);
              onDirtyChange(value);
            }}
          />
        }
      />
    </SettingsCard>
  );
}

function Demo({ onClose }: { onClose: () => void }) {
  const [isOpen, setIsOpen] = useState(false);
  const [panel, setPanel] = useState<PanelId>("agents");
  return (
    <VStack gap={2}>
      <Button label="Open settings" onClick={() => setIsOpen(true)} />
      <Text type="supporting">{isOpen ? "Open" : "Closed"}</Text>
      <SettingsDialog
        isOpen={isOpen}
        onClose={() => {
          setIsOpen(false);
          onClose();
        }}
        requestedPanel={panel}
        onPanelChange={setPanel}
        requestedSetting={null}
        keys={{ enter: "Enter", newLine: "Shift+Enter", send: "Ctrl+Enter" }}
        renderPanel={(panel, onDirtyChange) => (
          <VStack gap={2}>
            <FakePanel
              key={panel}
              panel={panel}
              onDirtyChange={onDirtyChange}
            />
            {/* As a toast over the dialog does. */}
            <Button label="Show About" onClick={() => setPanel("about")} />
          </VStack>
        )}
      />
    </VStack>
  );
}

const meta = {
  title: "Settings/SettingsDialog",
  component: Demo,
  args: { onClose: fn() },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

// Search is a combobox: arrows move through the results without leaving the
// field, Enter opens the one picked, Escape clears it first.
export const Search: Story = {
  play: async ({ userEvent, args }) => {
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(await screen.findByText("The agents card")).toBeVisible();
    const field = screen.getByRole("combobox", { name: "Search settings" });
    field.focus();
    await userEvent.keyboard("debug");
    const options = await screen.findAllByRole("option");
    await expect(options.length).toBeGreaterThan(1);
    await expect(options[0]).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowDown}");
    await expect(field).toHaveAttribute("aria-activedescendant", options[1].id);
    await expect(field).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect(field).toHaveValue("");
    await expect(args.onClose).not.toHaveBeenCalled();
    await userEvent.keyboard("scrollback{Enter}");
    await expect(
      await screen.findByText("The terminal card"),
    ).toBeInTheDocument();
  },
};

// The nav switches panels; closing with unsaved input asks first.
export const UnsavedInput: Story = {
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    const about = await screen.findByRole("button", { name: "About" });
    about.focus();
    await userEvent.keyboard("{Enter}");
    await expect(await screen.findByText("The about card")).toBeInTheDocument();
    screen.getByRole("switch", { name: "Unsaved input" }).focus();
    await userEvent.keyboard(" ");
    await userEvent.keyboard("{Escape}");
    await expect(
      await screen.findByText("Discard changes?"),
    ).toBeInTheDocument();
    await expect(args.onClose).not.toHaveBeenCalled();
    (await screen.findByRole("button", { name: "Discard" })).focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(canvas.getByText("Closed")).toBeInTheDocument());
  },
};

// The app can ask for a panel while it's open, also one it asked for before.
export const AskedForWhileOpen: Story = {
  play: async ({ userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    const press = async (name: string) => {
      (await screen.findByRole("button", { name })).focus();
      await userEvent.keyboard("{Enter}");
    };
    for (const _ of [1, 2]) {
      await press("Show About");
      await expect(await screen.findByText("The about card")).toBeVisible();
      await press("Debug");
      await expect(await screen.findByText("The debug card")).toBeVisible();
    }
  },
};
