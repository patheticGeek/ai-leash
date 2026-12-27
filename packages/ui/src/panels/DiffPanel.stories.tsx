import type {
  ReviewComment,
  ReviewFiles,
  ReviewHunk,
} from "@ai-leash/core/types";
import type { DiffSourceKind } from "@ai-leash/core/workspace";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { expect, fireEvent, waitFor } from "storybook/test";
import { type DiffHunks, DiffPanel, NoDiffPanel } from "./DiffPanel";

const styles = stylex.create({
  panel: { width: "26rem", height: "24rem" },
});

const DIFF: ReviewFiles = {
  base: "origin/master",
  files: [
    {
      path: "src/login.ts",
      change: "modified",
      additions: 2,
      deletions: 1,
      staging: "unstaged",
      version: "1",
    },
    {
      path: "logo.png",
      change: "deleted",
      additions: 0,
      deletions: 0,
      isBinary: true,
      staging: "unstaged",
      version: "1",
    },
  ],
};
const HUNKS: ReviewHunk[] = [
  {
    header: "@@ -1,2 +1,3 @@",
    text: ' import { go } from "./router";\n-go("/");\n+const next = "/home";\n+go(next);',
  },
];

const comment = {
  path: "src/login.ts",
  startLine: 2,
  endLine: 2,
  createdAtMs: 0,
  anchor: { startLine: 2, endLine: 2 },
};
const COMMENTS: ReviewComment[] = [
  { ...comment, id: "new", snippet: "", body: "Name it better." },
  {
    ...comment,
    id: "old",
    snippet: 'go("/");',
    body: "Why drop this?",
    isRemoved: true,
  },
];

function Demo({
  diff,
  lines = "ready",
  comments,
  draft,
  open = [],
}: {
  diff: ReviewFiles | undefined;
  // How far an open file's lines are.
  lines?: DiffHunks["status"];
  comments?: ReviewComment[];
  // The text of a comment the app is writing on line 2.
  draft?: string;
  open?: string[];
}) {
  const [source, setSource] = useState<DiffSourceKind>("uncommitted");
  const [openPaths, setOpenPaths] = useState<ReadonlySet<string>>(
    new Set(open),
  );
  const [last, setLast] = useState("none");
  const hunks: Record<DiffHunks["status"], DiffHunks> = {
    pending: { status: "pending" },
    error: {
      status: "error",
      error: "git isn't there.",
      onRetry: () => setLast("retry"),
    },
    ready: { status: "ready", hunks: HUNKS },
  };
  return (
    <VStack gap={2}>
      <VStack xstyle={styles.panel}>
        <DiffPanel
          source={source}
          onSourceChange={setSource}
          diff={diff}
          onRetry={() => setLast("retry")}
          openPaths={openPaths}
          onOpenPathsChange={setOpenPaths}
          hunksOf={() => hunks[lines]}
          canOpenFile={() => true}
          onOpenFile={(path) => setLast(`open ${path}`)}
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
                      path: "src/login.ts",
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
      canvas.getByText("Last: open src/login.ts"),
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

// The web demo's script writes a comment; anyone can take it over.
export const WrittenByTheApp: Story = {
  args: { comments: [], draft: "Name it", open: ["src/login.ts"] },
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
  args: { diff: { files: [], isNotARepository: true } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Not a git repository")).toBeInTheDocument();
  },
};

export const Loading: Story = { args: { diff: undefined } };

// Its lines are read once a file is open.
export const LoadingLines: Story = {
  args: { lines: "pending", open: ["src/login.ts"] },
};

export const LinesFailed: Story = {
  args: { lines: "error", open: ["src/login.ts", "logo.png"] },
  play: async ({ canvas, userEvent }) => {
    // Nothing is read of a binary one.
    await expect(canvas.getByText("Binary file, not shown.")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(canvas.getByText("Last: retry")).toBeInTheDocument();
  },
};

export const NoCheckout: Story = { render: () => <NoDiffPanel /> };
