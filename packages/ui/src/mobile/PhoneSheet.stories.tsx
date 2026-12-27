import { Button } from "@astryxdesign/core/Button";
import { TextInput } from "@astryxdesign/core/TextInput";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Gauge } from "lucide-react";
import { useState } from "react";
import { expect, fn, screen, waitFor, within } from "storybook/test";
import { PhoneRows, RadioRows } from "./PhoneRows";
import { PhoneSheet, type PhoneSheetProps, SheetForm } from "./PhoneSheet";
import { phone, useSheets } from "./storyFixtures";

const meta = {
  title: "Mobile/PhoneSheet",
  component: PhoneSheet,
  args: {
    isOpen: true,
    onClose: fn(),
    title: "Message options",
    children: null,
  },
  decorators: [phone],
} satisfies Meta<typeof PhoneSheet>;

export default meta;
type Story = StoryObj<typeof meta>;

function Pages({ onClose }: PhoneSheetProps) {
  const [sheet, setSheet] = useSheets<"options" | "effort">("options");
  const isPage = sheet === "effort";
  return (
    <PhoneSheet
      isOpen={sheet !== null}
      onClose={() => {
        onClose();
        setSheet(null, true);
      }}
      title={isPage ? "Effort" : "Message options"}
      onBack={isPage ? () => setSheet(null) : undefined}
    >
      {isPage ? (
        <RadioRows
          label="Effort"
          rows={[
            { value: "low", name: "Low" },
            { value: "high", name: "High" },
          ]}
          value="high"
          onChange={() => setSheet(null)}
        />
      ) : (
        <PhoneRows
          label="Options"
          rows={[
            {
              id: "effort",
              label: "Effort: High",
              title: "Effort",
              description: "High",
              icon: Gauge,
              hasChevron: true,
            },
          ]}
          onActivate={() => setSheet("effort")}
        />
      )}
    </PhoneSheet>
  );
}

// Nothing opens over a sheet: a page takes its place, with Back at the top.
export const WithPages: Story = {
  render: (args) => <Pages {...args} />,
  play: async ({ args, userEvent }) => {
    const sheet = within(
      await screen.findByRole("dialog", { name: "Message options" }),
    );
    await expect(sheet.queryByRole("button", { name: "Back" })).toBeNull();
    await userEvent.click(sheet.getByRole("option"));
    await expect(screen.getAllByRole("dialog")).toHaveLength(1);
    const page = within(await screen.findByRole("dialog", { name: "Effort" }));
    await userEvent.click(page.getByRole("button", { name: "Back" }));
    await screen.findByRole("dialog", { name: "Message options" });
    await userEvent.click(sheet.getByRole("option"));
    await userEvent.keyboard("{Escape}");
    await expect(args.onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
};

function Rename({ onClose }: PhoneSheetProps) {
  const [name, setName] = useState("Fix the flaky upload test");
  return (
    <PhoneSheet isOpen onClose={onClose} title="Rename thread" isForm>
      <SheetForm onSubmit={onClose}>
        <TextInput
          label="Name"
          width="100%"
          value={name}
          onChange={(next) => setName(next)}
        />
        <Button type="submit" variant="primary" size="lg" label="Rename" />
      </SheetForm>
    </PhoneSheet>
  );
}

// Enter is its button, as in any form.
export const Form: Story = {
  render: (args) => <Rename {...args} />,
  play: async ({ args, userEvent }) => {
    await userEvent.type(
      await screen.findByRole("textbox", { name: "Name" }),
      " again{Enter}",
    );
    await expect(args.onClose).toHaveBeenCalledTimes(1);
  },
};
