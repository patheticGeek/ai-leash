import type { GitDiff } from "@ai-leash/core/types";
import type { DiffSourceKind } from "@ai-leash/core/workspace";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { expect, waitFor } from "storybook/test";
import { DiffPanel, NoDiffPanel } from "./DiffPanel";

const styles = stylex.create({
  panel: { width: "26rem", height: "24rem" },
});

const file = {
  origPath: null,
  isBinary: false,
  isTooLarge: false,
  staging: "unstaged" as const,
};

const DIFF: GitDiff = {
  base: "origin/master",
  files: [
    {
      ...file,
      path: "/r/src/login.ts",
      change: "modified",
      additions: 2,
      deletions: 1,
      hunks: [
        {
          header: "@@ -1,2 +1,3 @@",
          text: ' import { go } from "./router";\n-go("/");\n+const next = "/home";\n+go(next);',
        },
      ],
    },
    {
      ...file,
      path: "/r/logo.png",
      change: "deleted",
      additions: 0,
      deletions: 0,
      isBinary: true,
      hunks: [],
    },
  ],
};

function Demo({ diff }: { diff: GitDiff | null | undefined }) {
  const [source, setSource] = useState<DiffSourceKind>("uncommitted");
  const [last, setLast] = useState("none");
  return (
    <VStack gap={2}>
      <VStack xstyle={styles.panel}>
        <DiffPanel
          checkoutPath="/r"
          source={source}
          onSourceChange={setSource}
          diff={diff}
          onRetry={() => setLast("retry")}
          canOpenFile={() => true}
          onOpenFile={(path) => setLast(`open ${path}`)}
        />
      </VStack>
      <Text type="supporting">Last: {last}</Text>
    </VStack>
  );
}

const meta = {
  title: "Panels/DiffPanel",
  component: Demo,
  args: { diff: DIFF },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

// The files are one tab stop: arrows move, Enter opens and closes one, → and
// ← too, and "Open file" is in the row's menu.
export const Keyboard: Story = {
  play: async ({ canvas, userEvent }) => {
    const item = (name: RegExp) => canvas.getByRole("treeitem", { name });
    // The toolbar, then the list.
    await userEvent.tab();
    await userEvent.tab();
    const login = item(/login\.ts/);
    await expect(login).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(login).toHaveAttribute("aria-expanded", "true"));
    await userEvent.keyboard("{ArrowLeft}");
    await waitFor(() =>
      expect(login).toHaveAttribute("aria-expanded", "false"),
    );
    await userEvent.keyboard("{ArrowDown}");
    await expect(item(/logo\.png/)).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await expect(
      await canvas.findByText("Binary file, not shown."),
    ).toBeInTheDocument();
    await userEvent.keyboard("{ArrowUp}");
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await waitFor(() =>
      expect(document.activeElement).toHaveTextContent("Open file"),
    );
    await userEvent.keyboard("{Enter}");
    await expect(
      canvas.getByText("Last: open /r/src/login.ts"),
    ).toBeInTheDocument();
  },
};

export const NotARepository: Story = {
  args: { diff: null },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Not a git repository")).toBeInTheDocument();
  },
};

export const Loading: Story = { args: { diff: undefined } };

export const NoCheckout: Story = { render: () => <NoDiffPanel /> };
