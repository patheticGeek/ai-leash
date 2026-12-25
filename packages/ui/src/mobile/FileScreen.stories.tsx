import type { FileText } from "@ai-leash/core/host";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen, within } from "storybook/test";
import { type FileContent, FileScreen } from "./FileScreen";
import { comments, connection, phone, useSheets } from "./storyFixtures";

const PATH = "src/middleware.ts";
const SOURCE = [
  'import { getSession } from "./session";',
  "",
  "export async function middleware(request: Request) {",
  "  const session = await getSession(request);",
  "  const url = new URL(request.url);",
  '  if (url.pathname === "/login") {',
  "    return null;",
  "  }",
  "  if (!session) {",
  '    const next = encodeURIComponent(url.pathname + url.search + "&a-long-line-that-scrolls=sideways");',
  '    return redirect("/login?next=" + next);',
  "  }",
  "  return null;",
  "}",
].join("\n");

const textOf = (text: string, more?: Partial<FileText>): FileContent => ({
  status: "text",
  text: {
    path: PATH,
    text,
    page: 0,
    pageCount: 1,
    firstLine: 1,
    lineCount: text.split("\n").length,
    isCut: false,
    isBinary: false,
    ...more,
  },
});

const meta = {
  title: "Mobile/FileScreen",
  component: FileScreen,
  args: {
    connection,
    path: PATH,
    change: "modified",
    content: textOf(SOURCE),
    onReload: fn(),
    mode: null,
    onModeChange: fn(),
    onPageChange: fn(),
    comments: [],
    isReadOnly: false,
    onAdd: fn(async () => {}),
    onEdit: fn(async () => {}),
    onDelete: fn(),
    problem: null,
    onDismissProblem: fn(),
    sheet: null,
    onSheetChange: fn(),
    onShowDiff: fn(),
    onMention: fn(),
    onBack: fn(),
    onRetry: fn(),
    onConnect: fn(),
  },
  decorators: [phone],
  render: Held,
} satisfies Meta<typeof FileScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

// The app keeps which sheet is open.
function Held(args: Parameters<typeof FileScreen>[0]) {
  const [sheet, setSheet] = useSheets(args.sheet, args.onSheetChange);
  return <FileScreen {...args} sheet={sheet} onSheetChange={setSheet} />;
}

const sheetOf = async (name: string) =>
  within(await screen.findByRole("dialog", { name }));
const numberOf = (canvasElement: HTMLElement, row: number) => {
  const line = canvasElement.querySelector(`[data-diff-row="${row}"]`);
  if (!line) throw new Error(`no row ${row}`);
  return line;
};

export const Code: Story = {
  play: async ({ args, canvas, canvasElement, userEvent }) => {
    await expect(canvas.getByText("src · modified")).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Show its diff" }),
    );
    await expect(args.onShowDiff).toHaveBeenCalled();
    await userEvent.click(
      canvas.getByRole("button", { name: "Mention in thread" }),
    );
    await expect(args.onMention).toHaveBeenCalled();

    await userEvent.click(numberOf(canvasElement, 2));
    const sheet = await sheetOf("Comment on line 3");
    await userEvent.type(sheet.getByRole("textbox"), "Why?");
    await userEvent.click(sheet.getByRole("button", { name: "Comment" }));
    await expect(args.onAdd).toHaveBeenCalledWith(
      PATH,
      expect.objectContaining({ startLine: 3, endLine: 3 }),
      "Why?",
    );
  },
};

// Only what's on this file's lines.
export const WithComments: Story = {
  args: { comments, marked: { startLine: 4, endLine: 6 }, isReadOnly: true },
  play: async ({ args, canvas, canvasElement, userEvent }) => {
    await expect(canvas.getByText("Comment on lines 10–11")).toBeVisible();
    await userEvent.click(numberOf(canvasElement, 2));
    await expect(screen.queryByRole("dialog")).toBeNull();
    await expect(args.onAdd).not.toHaveBeenCalled();
  },
};

export const LongFile: Story = {
  args: {
    content: textOf(SOURCE, {
      page: 1,
      pageCount: 3,
      firstLine: 3001,
      lineCount: 7200,
      isCut: true,
    }),
  },
  play: async ({ args, canvas, canvasElement, userEvent }) => {
    await expect(canvas.getByText("Lines 3,001–3,014 of 7,200")).toBeVisible();
    await expect(
      canvas.getByText("A line here is too long, and is cut"),
    ).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Next lines" }));
    await expect(args.onPageChange).toHaveBeenCalledWith(2);
    await userEvent.click(
      canvas.getByRole("button", { name: "Previous lines" }),
    );
    await expect(args.onPageChange).toHaveBeenCalledWith(0);
    await userEvent.click(numberOf(canvasElement, 0));
    await sheetOf("Comment on line 3001");
  },
};

export const MarkdownPreview: Story = {
  args: {
    path: "docs/sign-in.md",
    change: undefined,
    onShowDiff: undefined,
    mode: "preview",
    content: textOf("# Signing in\n\nThe redirect keeps the **query**."),
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByRole("heading", { name: "Signing in" }),
    ).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Source" }));
    await expect(args.onModeChange).toHaveBeenCalledWith("source");
    await expect(
      canvas.queryByRole("button", { name: "Show its diff" }),
    ).toBeNull();
  },
};

const DRAWING =
  '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><rect width="240" height="160" rx="16" fill="#3d7a5c"/></svg>';

export const Picture: Story = {
  args: {
    path: "public/card.svg",
    mode: "preview",
    content: {
      status: "image",
      bytes: new TextEncoder().encode(DRAWING),
      url: `data:image/svg+xml,${encodeURIComponent(DRAWING)}`,
    },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("img", { name: "card.svg" })).toBeVisible();
  },
};

export const Binary: Story = {
  args: { path: "data/app.db", content: textOf("", { isBinary: true }) },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Binary file")).toBeVisible();
  },
};

export const Empty: Story = {
  args: { content: textOf("", { lineCount: 0 }) },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Empty file")).toBeVisible();
  },
};

export const Loading: Story = {
  args: {
    path: "docs/handbook.pdf",
    content: { status: "loading", progress: { done: 0.4, size: 5_000_000 } },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/^40% of /)).toBeVisible();
  },
};

export const NotRead: Story = {
  args: { content: { status: "error", error: "No such file" } },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("Couldn't open middleware.ts")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: /again|retry/i }));
    await expect(args.onReload).toHaveBeenCalled();
  },
};

const LOCKED =
  "Git ignores this file, so a phone that can only read can't open it. Give this phone Read & write on the computer, in Settings > Connectivity.";

// Trying again wouldn't help, and there's nothing to preview.
export const Locked: Story = {
  args: {
    path: "notes/local.md",
    change: "ignored",
    mode: "preview",
    content: { status: "locked", why: LOCKED },
    onShowDiff: undefined,
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("local.md is locked")).toBeVisible();
    await expect(canvas.getByText(LOCKED)).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Source" })).toBeNull();
    await expect(
      canvas.queryByRole("button", { name: /again|retry/i }),
    ).toBeNull();
  },
};
