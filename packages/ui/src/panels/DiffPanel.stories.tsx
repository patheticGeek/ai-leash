import type { GitDiff } from "@ai-leash/core/types";
import type { DiffSourceKind } from "@ai-leash/core/workspace";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { expect, fireEvent, waitFor } from "storybook/test";
import type { DiffReview } from "./DiffLines";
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

const anchor = (line: number) => ({
  startLine: line,
  endLine: line,
  outdated: false,
});
const comment = {
  path: "/r/src/login.ts",
  startLine: 2,
  endLine: 2,
  createdAt: 0,
};
const COMMENTS: DiffReview["comments"] = [
  {
    comment: { ...comment, id: "new", snippet: "", body: "Name it better." },
    anchor: anchor(2),
  },
  {
    comment: {
      ...comment,
      id: "old",
      snippet: 'go("/");',
      body: "Why drop this?",
      isRemoved: true,
    },
    anchor: anchor(2),
  },
];

function Demo({
  diff,
  comments,
  draft,
  shownPath,
}: {
  diff: GitDiff | null | undefined;
  comments?: DiffReview["comments"];
  // The text of a comment the app is writing on line 2.
  draft?: string;
  shownPath?: string;
}) {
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
          shownPath={shownPath}
          review={
            comments && {
              saveKeys: "⌃↵",
              comments,
              onAdd: (_, { startLine, endLine, isRemoved }, body) =>
                setLast(
                  `add ${isRemoved ? "removed " : ""}${startLine}-${endLine} ${body}`,
                ),
              onEdit: (id) => setLast(`edit ${id}`),
              onDelete: (id) => setLast(`delete ${id}`),
              draft:
                draft === undefined
                  ? null
                  : {
                      path: "/r/src/login.ts",
                      target: { startLine: 2, endLine: 2, snippet: "" },
                      body: draft,
                      onCancel: () => setLast("cancel"),
                    },
            }
          }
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

// Comments sit under their lines. The `+` beside a line, dragged down one,
// opens the box for both.
export const Comments: Story = {
  args: { comments: COMMENTS },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(canvas.getByRole("treeitem", { name: /login\.ts/ }));
    await expect(
      await canvas.findByText("Comment on removed line 2"),
    ).toBeInTheDocument();
    await expect(canvas.getByText("Comment on line 2")).toBeInTheDocument();
    const row = (n: number) => {
      const line = canvasElement.querySelectorAll("[data-line]")[n];
      if (!line) throw new Error(`no row ${n}`);
      return line;
    };
    const gutter = canvasElement.querySelector("[data-diff-gutter]");
    if (!gutter) throw new Error("no gutter");
    // Points at a row by hand, as the tests' DOM lays nothing out.
    const { elementFromPoint } = document;
    let under = row(3);
    document.elementFromPoint = () => under;
    try {
      const pointer = { button: 0, pointerId: 1 };
      gutter.setPointerCapture = () => {};
      await fireEvent.pointerDown(gutter, pointer);
      under = row(4);
      await fireEvent.pointerMove(gutter, pointer);
      await fireEvent.pointerUp(gutter, pointer);
    } finally {
      document.elementFromPoint = elementFromPoint;
    }
    await userEvent.type(
      await canvas.findByRole("textbox"),
      "Both?{Control>}{Enter}{/Control}",
    );
    await expect(canvas.getByText("Last: add 2-3 Both?")).toBeInTheDocument();
  },
};

// The web demo's script opens a file and writes a comment; anyone can take it
// over.
export const WrittenByTheApp: Story = {
  args: { comments: [], draft: "Name it", shownPath: "/r/src/login.ts" },
  play: async ({ canvas, userEvent }) => {
    await expect(
      canvas.getByRole("treeitem", { name: /login\.ts/ }),
    ).toHaveAttribute("aria-expanded", "true");
    const box = await canvas.findByRole("textbox");
    await expect(box).toHaveValue("Name it");
    await userEvent.type(box, " better.{Control>}{Enter}{/Control}");
    await expect(
      canvas.getByText("Last: add 2-2 Name it better."),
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
