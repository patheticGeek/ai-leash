import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { expect } from "storybook/test";
import { HtmlPreviewPanel } from "./HtmlPreviewPanel";

const styles = stylex.create({
  panel: { width: "26rem", height: "18rem" },
});

function Demo({ html, error }: { html: string | null; error?: string }) {
  const [last, setLast] = useState("none");
  return (
    <VStack gap={2}>
      <VStack xstyle={styles.panel}>
        <HtmlPreviewPanel
          title="Prototype"
          path="/r/prototype.html"
          html={html}
          error={error}
          onReload={() => setLast("reload")}
          onSave={() => setLast("save")}
        />
      </VStack>
      <Text type="supporting">Last: {last}</Text>
    </VStack>
  );
}

const meta = {
  title: "Panels/HtmlPreviewPanel",
  component: Demo,
  args: { html: "<h1>Prototype</h1>" },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

// The toolbar is one tab stop: the arrows move between its buttons.
export const Keyboard: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await expect(canvas.getByRole("button", { name: "Reload" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Last: reload")).toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Save as file" }));
    await expect(canvas.getByText("Last: save")).toBeInTheDocument();
  },
};

export const Unreadable: Story = {
  args: { html: null, error: "No such file" },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/No such file/)).toBeInTheDocument();
    await expect(
      canvas.getByRole("button", { name: "Copy HTML" }),
    ).toHaveAttribute("aria-disabled", "true");
  },
};
