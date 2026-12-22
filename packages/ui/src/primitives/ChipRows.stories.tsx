import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { X } from "lucide-react";
import { useState } from "react";
import { expect, waitFor } from "storybook/test";
import { ChipOption, ChipRows } from "./ChipRows";

function Files() {
  const [files, setFiles] = useState(["alpha.md", "beta.md", "gamma.md"]);
  const [said, setSaid] = useState("nothing");
  const remove = (name: string) =>
    setFiles((all) => all.filter((f) => f !== name));
  return (
    <VStack gap={2}>
      <Button label="Before" />
      {files.length > 0 && (
        <ChipRows
          label="Files"
          menuLabel="File options"
          onFocusLost={() => setSaid("focus lost")}
          rows={files.map((name) => ({
            id: name,
            label: name,
            onActivate:
              name === "alpha.md" ? () => setSaid(`open ${name}`) : undefined,
            actions: [
              {
                id: "remove",
                label: "Remove",
                icon: X,
                shortcut: "Delete",
                onSelect: () => remove(name),
              },
            ],
            render: (option) => (
              <ChipOption {...option}>
                <Token label={name} onRemove={() => remove(name)} />
              </ChipOption>
            ),
          }))}
        />
      )}
      <Button label="After" />
      <Text>Said: {said}</Text>
    </VStack>
  );
}

const meta = {
  title: "UI/ChipRows",
  component: Files,
} satisfies Meta<typeof Files>;

export default meta;
type Story = StoryObj<typeof meta>;

// One tab stop (the chips' × aren't), ← → between chips, Enter activates or
// opens the menu, Delete removes and focus goes to the neighbour.
export const Removable: Story = {
  play: async ({ canvas, userEvent }) => {
    const chip = (name: string) => canvas.getByRole("option", { name });
    await userEvent.tab();
    await userEvent.tab();
    await expect(chip("alpha.md")).toHaveFocus();
    await userEvent.tab();
    await expect(canvas.getByRole("button", { name: "After" })).toHaveFocus();
    await userEvent.tab({ shift: true });
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Said: open alpha.md")).toBeInTheDocument();

    await userEvent.keyboard("{ArrowRight}");
    await expect(chip("beta.md")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(
        document.activeElement?.closest('[role="menu"]')?.textContent,
      ).toContain("Remove"),
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(chip("beta.md")).toHaveFocus());
    await userEvent.keyboard("{Delete}");
    await waitFor(() => expect(chip("gamma.md")).toHaveFocus());
    await userEvent.keyboard("{Delete}");
    await waitFor(() => expect(chip("alpha.md")).toHaveFocus());
    await userEvent.keyboard("{Delete}");
    await expect(canvas.getByText("Said: focus lost")).toBeInTheDocument();
  },
};
