import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fireEvent, fn, screen, waitFor, within } from "storybook/test";
import type { DiffHunks } from "../panels/DiffPanel";
import { DiffScreen } from "./DiffScreen";
import {
  comments,
  connection,
  diff,
  diffHunks,
  phone,
  rowOf,
  useSheets,
} from "./storyFixtures";

const READ_ONLY =
  "This phone can only read. Give it Read & write on studio-laptop, in Settings > Connectivity.";
const PATH = "src/middleware.ts";

const meta = {
  title: "Mobile/DiffScreen",
  component: DiffScreen,
  args: {
    connection,
    subtitle: "Fix the login redirect loop",
    source: "uncommitted",
    onSourceChange: fn(),
    diff,
    error: null,
    onReload: fn(),
    isReloading: false,
    openPaths: new Set<string>(),
    onOpenPathsChange: fn(),
    hunksOf: ({ path }): DiffHunks => ({
      status: "ready",
      hunks: diffHunks[path] ?? [],
    }),
    comments,
    onAdd: fn(async () => {}),
    onEdit: fn(async () => {}),
    onDelete: fn(),
    sending: {
      note: "",
      onNoteChange: fn(),
      attachmentCount: 0,
      onSend: fn(),
      isSending: false,
      isQueued: false,
    },
    problem: null,
    onDismissProblem: fn(),
    sheet: null,
    onSheetChange: fn(),
    onBack: fn(),
    onRetry: fn(),
    onConnect: fn(),
  },
  decorators: [phone],
  render: Held,
} satisfies Meta<typeof DiffScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

// The app keeps which files are open, the note and which sheet is.
function Held(args: Parameters<typeof DiffScreen>[0]) {
  const [openPaths, setOpenPaths] = useState(args.openPaths);
  const [note, setNote] = useState(args.sending?.note ?? "");
  const [sheet, setSheet] = useSheets(args.sheet, args.onSheetChange);
  return (
    <DiffScreen
      {...args}
      openPaths={openPaths}
      onOpenPathsChange={(paths) => {
        setOpenPaths(paths);
        args.onOpenPathsChange(paths);
      }}
      sending={args.sending && { ...args.sending, note, onNoteChange: setNote }}
      sheet={sheet}
      onSheetChange={setSheet}
    />
  );
}

const sheetOf = async (name: string) =>
  within(await screen.findByRole("dialog", { name }));
const isClosed = () =>
  waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
const fileRow = (canvas: ReturnType<typeof within>, name: RegExp) =>
  canvas.getByRole("treeitem", { name });

// Files open in place; what's on a file that didn't change is still there.
export const Files: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText(/^3 files/)).toBeVisible();
    const row = fileRow(canvas, /middleware\.ts/);
    await expect(within(row).getByLabelText("1 comment")).toBeVisible();
    await userEvent.click(row);
    await expect(row).toHaveAttribute("aria-expanded", "true");
    await expect(canvas.getByText("Comment on lines 10–11")).toBeVisible();
    await expect(canvas.getByText("docs/sign-in.md")).toBeVisible();
    await userEvent.click(fileRow(canvas, /logo\.png/));
    await expect(canvas.getByText("Binary file, not shown.")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Collapse all" }));
    await expect(row).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(canvas.getByRole("button", { name: "Expand all" }));
    await expect(args.onOpenPathsChange).toHaveBeenLastCalledWith(
      new Set(diff.files.map((f) => f.path)),
    );
  },
};

const numberOf = (canvasElement: HTMLElement, row: number) => {
  const line = canvasElement.querySelector(`[data-diff-row="${row}"]`);
  if (!line) throw new Error(`no row ${row}`);
  return line;
};

// A tap on a line's number, removed ones too.
export const Commenting: Story = {
  args: { openPaths: new Set([PATH]), comments: [], sending: null },
  play: async ({ args, canvas, canvasElement, userEvent }) => {
    // Between the parts there's nothing to comment on.
    await expect(canvas.getByText("Lines 9 to 14")).toBeVisible();
    await userEvent.click(numberOf(canvasElement, 2));
    await sheetOf("Comment on removed line 10");
    // The lines are still there to tap: it's about others then.
    await userEvent.click(numberOf(canvasElement, 4));
    const sheet = await sheetOf("Comment on line 11");
    await userEvent.type(sheet.getByRole("textbox"), "Why?");
    await userEvent.click(sheet.getByRole("button", { name: "Comment" }));
    await expect(args.onAdd).toHaveBeenCalledWith(
      PATH,
      expect.objectContaining({ startLine: 11, endLine: 11 }),
      "Why?",
    );
    await isClosed();
  },
};

// A finger hits one line of several more easily with buttons.
export const MoreLines: Story = {
  ...Commenting,
  play: async ({ canvasElement, userEvent }) => {
    await userEvent.click(numberOf(canvasElement, 4));
    const sheet = await sheetOf("Comment on line 11");
    await userEvent.click(sheet.getByRole("button", { name: "Line below" }));
    await sheetOf("Comment on lines 11–12");
    await userEvent.click(sheet.getByRole("button", { name: "Line above" }));
    await sheetOf("Comment on lines 10–12");
  },
};

// Its ⋮ changes one that's there.
export const ChangingAComment: Story = {
  args: { openPaths: new Set([PATH]) },
  play: async ({ args, canvas, userEvent }) => {
    const open = async () => {
      await userEvent.click(
        canvas.getAllByRole("button", { name: "Comment actions" })[0],
      );
      return sheetOf("Comment on lines 10–11");
    };
    await userEvent.click((await open()).getByRole("option", { name: "Edit" }));
    const edit = await sheetOf("Edit comment");
    const text = edit.getByRole("textbox");
    await expect(text).toHaveValue(comments[0].body);
    await userEvent.clear(text);
    await userEvent.type(text, "All of it");
    await userEvent.click(edit.getByRole("button", { name: "Save" }));
    await expect(args.onEdit).toHaveBeenCalledWith("c1", "All of it");
    await isClosed();
    await userEvent.click(
      (await open()).getByRole("option", { name: "Delete" }),
    );
    await expect(args.onDelete).toHaveBeenCalledWith("c1");
    await isClosed();
  },
};

// Held, it's dragged over several.
export const CommentingOnSeveral: Story = {
  ...Commenting,
  play: async ({ canvasElement }) => {
    const [from, to] = [3, 5].map((row) => numberOf(canvasElement, row));
    const { elementFromPoint } = document;
    // The tests' DOM lays nothing out.
    document.elementFromPoint = () => to;
    const { className } = from;
    try {
      await fireEvent.pointerDown(from, { button: 0 });
      await waitFor(() => expect(from.className).not.toBe(className));
      await fireEvent.pointerMove(from);
      await fireEvent.pointerUp(from);
      await fireEvent.click(from);
    } finally {
      document.elementFromPoint = elementFromPoint;
    }
    await sheetOf("Comment on lines 10–12");
  },
};

// What was written stays until the computer has it.
export const NotSaved: Story = {
  args: {
    ...Commenting.args,
    // The app rejects with why.
    onAdd: fn(() => Promise.reject("Not connected")),
  },
  play: async ({ canvasElement, userEvent }) => {
    await userEvent.click(numberOf(canvasElement, 4));
    const sheet = await sheetOf("Comment on line 11");
    await userEvent.type(sheet.getByRole("textbox"), "Why?");
    await userEvent.click(sheet.getByRole("button", { name: "Comment" }));
    await expect(await sheet.findByText("Not connected")).toBeVisible();
    await expect(sheet.getByRole("textbox")).toHaveValue("Why?");
  },
};

export const Sending: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Send review (2)" }),
    );
    const sheet = await sheetOf("Send review");
    await userEvent.type(
      sheet.getByRole("textbox", { name: /^Overall note/ }),
      "Nice work",
    );
    await userEvent.click(
      sheet.getByRole("button", { name: "Send review (2)" }),
    );
    await expect(args.sending?.onSend).toHaveBeenCalled();
  },
};

export const Comparing: Story = {
  args: { diff: { ...diff, base: "main" } },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText(/^vs main · 3 files/)).toBeVisible();
    await userEvent.click(rowOf(canvas, "Compare: Uncommitted changes"));
    const sheet = await sheetOf("Compare");
    const [now, other] = sheet.getAllByRole("option");
    await expect(now).toHaveAttribute("aria-selected", "true");
    await userEvent.click(other);
    await expect(args.onSourceChange).toHaveBeenCalledWith("branch");
    await isClosed();
  },
};

export const ReadOnly: Story = {
  args: {
    openPaths: new Set([PATH]),
    cannotComment: READ_ONLY,
    sending: null,
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await expect(
      canvas.getByRole("button", { name: /^This phone can only read/ }),
    ).toBeVisible();
    await expect(canvas.getByText("Comment on lines 10–11")).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Comment actions" }),
    ).toBeNull();
    await userEvent.click(numberOf(canvasElement, 4));
    await expect(screen.queryByRole("dialog")).toBeNull();
  },
};

const onRetryLines = fn();

export const FileNotLoaded: Story = {
  args: {
    openPaths: new Set([PATH, "src/auth/session.ts"]),
    hunksOf: ({ path }): DiffHunks =>
      path === PATH
        ? { status: "error", error: "Not connected", onRetry: onRetryLines }
        : { status: "pending" },
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(onRetryLines).toHaveBeenCalled();
  },
};

export const NoChanges: Story = {
  args: { diff: { files: [] }, comments: [], sending: null },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No changes")).toBeVisible();
  },
};

export const NotARepository: Story = {
  args: {
    diff: { files: [], isNotARepository: true },
    comments: [],
    sending: null,
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Not a git repository")).toBeVisible();
  },
};

export const Failed: Story = {
  args: {
    diff: undefined,
    error: "There's no default branch to compare with.",
    comments: [],
    sending: null,
  },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.onReload).toHaveBeenCalled();
  },
};

export const Loading: Story = {
  args: { diff: undefined, comments: [], sending: null },
};

export const OldComputer: Story = {
  args: {
    diff: undefined,
    comments: [],
    sending: null,
    cannotOpen:
      "Update AI Leash on studio-laptop to see what changed from here.",
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No diff to show")).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Refresh" })).toBeNull();
  },
};
