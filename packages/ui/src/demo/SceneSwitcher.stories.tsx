import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect } from "storybook/test";
import { SceneSwitcher } from "./SceneSwitcher";

const SCENES = [
  { id: "agent", title: "Agent thread" },
  { id: "board", title: "Project board" },
  { id: "palette", title: "Commands" },
];

function Demo({
  hasPlayback = true,
  isCompact,
}: {
  hasPlayback?: boolean;
  isCompact?: boolean;
}) {
  const [sceneId, setSceneId] = useState("agent");
  const [isPlaying, setPlaying] = useState(true);
  return (
    <SceneSwitcher
      note="A scripted demo: no agent runs here."
      isCompact={isCompact}
      scenes={SCENES}
      sceneId={sceneId}
      onSceneChange={setSceneId}
      isPlaying={isPlaying}
      onPlayingChange={hasPlayback ? setPlaying : undefined}
    />
  );
}

const meta = {
  title: "Demo/SceneSwitcher",
  component: Demo,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

// The scenes are one tab stop with the arrows inside; Previous and Next wrap.
export const Playing: Story = {
  play: async ({ canvas, userEvent }) => {
    const scene = (name: string) => canvas.getByRole("radio", { name });
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByRole("button", { name: "Play" })).toHaveFocus();

    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(scene("Commands")).toBeChecked();

    await userEvent.tab();
    await expect(scene("Commands")).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}");
    await expect(scene("Project board")).toBeChecked();

    await userEvent.tab();
    await userEvent.keyboard("{Enter}{Enter}");
    await expect(scene("Agent thread")).toBeChecked();
  },
};

export const ReducedMotion: Story = {
  args: { hasPlayback: false },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("button", { name: "Pause" })).toBeNull();
    await expect(
      canvas.getByRole("button", { name: "Next scene" }),
    ).toBeInTheDocument();
  },
};

export const Compact: Story = {
  args: { isCompact: true },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.queryByRole("radio")).toBeNull();
    await expect(canvas.getByText("Agent thread")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Next scene" }));
    await expect(canvas.getByText("Project board")).toBeVisible();
  },
};
