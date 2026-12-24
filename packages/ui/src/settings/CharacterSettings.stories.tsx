import { NO_CHARACTER } from "@ai-leash/core/workspace";
import logoUrl from "@ai-leash/theme/logo.svg";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn } from "storybook/test";
import { createStaticUiHost, UiHostProvider } from "../host";
import { CharacterSettings } from "./CharacterSettings";

// The bundled artwork is the desktop app's; any image will do here.
const ARTWORK = Object.fromEntries(
  ["hello-kitty", "my-melody", "kuromi", "cinnamoroll"].map((id) => [
    id,
    logoUrl,
  ]),
);

// The selection an app would keep, changed as the panel asks.
function Demo({
  initial = NO_CHARACTER,
  onSelect,
  onOpen,
}: {
  initial?: string;
  onSelect: (id: string) => Promise<void>;
  onOpen: (url: string) => void;
}) {
  const [selected, setSelected] = useState(initial);
  return (
    <UiHostProvider host={createStaticUiHost({ openExternal: onOpen })}>
      <CharacterSettings
        selectedId={selected}
        defaultArtwork={ARTWORK}
        customArtwork={null}
        maxImageSize={1024 * 1024}
        onSelect={async (id) => {
          await onSelect(id);
          setSelected(id);
        }}
        onChooseImage={async () => {}}
        onRemoveImage={() => {}}
      />
    </UiHostProvider>
  );
}

const meta = {
  title: "Settings/Character",
  component: Demo,
  args: { onSelect: fn(async () => {}), onOpen: fn() },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

// Tab reaches the buttons in order; picking one shows its artwork card, whose
// link opens Sanrio's wallpapers through the host.
export const Pick: Story = {
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.tab();
    await expect(
      canvas.getByRole("button", { name: "None selected" }),
    ).toHaveFocus();
    await userEvent.tab();
    await expect(
      canvas.getByRole("button", { name: "Use Hello Kitty" }),
    ).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onSelect).toHaveBeenCalledWith("hello-kitty");
    await expect(
      await canvas.findByRole("button", { name: "Hello Kitty selected" }),
    ).toBeInTheDocument();
    await expect(
      canvas.getByText("Sanrio prototype artwork"),
    ).toBeInTheDocument();
    await userEvent.click(
      canvas.getByRole("button", { name: "Sanrio wallpapers" }),
    );
    await expect(args.onOpen).toHaveBeenCalledWith(
      expect.stringContaining("sanrio.com"),
    );
  },
};

// A selection that couldn't be saved says so and changes nothing.
export const SaveFails: Story = {
  args: {
    initial: "kuromi",
    onSelect: fn(async () => {
      throw new Error("disk full");
    }),
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Use None" }));
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "Could not save character theme: disk full",
    );
    await expect(
      canvas.getByRole("button", { name: "Kuromi selected" }),
    ).toBeInTheDocument();
  },
};
