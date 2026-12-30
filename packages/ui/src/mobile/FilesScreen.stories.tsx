import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, waitFor, within } from "storybook/test";
import type { FileEntry, FileMatch } from "../panels/fileRows";
import { FilesScreen, type FilesScreenProps } from "./FilesScreen";
import { connection, phone } from "./storyFixtures";

const file = (path: string, more?: Partial<FileEntry>): FileEntry => ({
  path,
  name: path.slice(path.lastIndexOf("/") + 1),
  mentionPath: path,
  isDir: false,
  canOpen: true,
  ...more,
});
const folder = (path: string, children?: FileEntry[]): FileEntry => ({
  ...file(path, { isDir: true, mentionPath: `${path}/` }),
  children,
});
const modified = {
  tone: "warning",
  marker: { letter: "M", label: "Modified", tone: "warning" },
} as const satisfies Partial<FileEntry>;

const entries = [
  folder("docs"),
  folder("src", [
    folder("src/empty", []),
    file("src/middleware.ts", modified),
    file("src/session.ts"),
  ]),
  file("README.md"),
];
const matches: FileMatch[] = [
  { ...file("src/session.ts"), folder: "src" },
  { ...file("session.md"), folder: "" },
];

const meta = {
  title: "Mobile/FilesScreen",
  component: FilesScreen,
  args: {
    connection,
    subtitle: "Fix the login redirect loop",
    entries,
    error: null,
    folderErrors: new Map(),
    onReload: fn(),
    isReloading: false,
    expandedPaths: new Set(["src"]),
    onExpandedChange: fn(),
    query: "",
    onQueryChange: fn(),
    matches: null,
    onOpen: fn(),
    onMention: fn(),
    isMenuOpen: false,
    onMenuOpenChange: fn(),
    onBack: fn(),
    onRetry: fn(),
    onConnect: fn(),
  },
  decorators: [phone],
  render: Held,
} satisfies Meta<typeof FilesScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

// The app keeps which folders are open, and whether the menu is.
function Held(args: FilesScreenProps) {
  const [expandedPaths, setExpandedPaths] = useState(args.expandedPaths);
  const [isMenuOpen, setIsMenuOpen] = useState(args.isMenuOpen);
  return (
    <FilesScreen
      {...args}
      isMenuOpen={isMenuOpen}
      onMenuOpenChange={(isOpen) => {
        args.onMenuOpenChange(isOpen);
        setIsMenuOpen(isOpen);
      }}
      expandedPaths={expandedPaths}
      onExpandedChange={(path, isExpanded) => {
        args.onExpandedChange(path, isExpanded);
        setExpandedPaths((was) => {
          const next = new Set(was);
          if (isExpanded) next.add(path);
          else next.delete(path);
          return next;
        });
      }}
    />
  );
}

export const Tree: Story = {
  play: async ({ args, canvas, userEvent }) => {
    // Its menu, as when it's held.
    canvas.getByRole("treeitem", { name: "docs" }).focus();
    await userEvent.keyboard("{ContextMenu}");
    const menu = within(await screen.findByRole("dialog", { name: "docs" }));
    // A folder only opens in place.
    await expect(menu.getAllByRole("option")).toHaveLength(1);
    menu.getByRole("option", { name: "Mention in thread" }).focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await expect(args.onMention).toHaveBeenCalledWith(
      expect.objectContaining({ mentionPath: "docs/" }),
    );

    const changed = canvas.getByRole("treeitem", { name: /middleware\.ts/ });
    await expect(within(changed).getByText("M")).toBeVisible();
    await userEvent.click(canvas.getByText("session.ts"));
    await expect(args.onOpen).toHaveBeenCalledWith("src/session.ts");

    // One that isn't here yet is asked for.
    await userEvent.click(canvas.getByRole("treeitem", { name: "docs" }));
    await expect(args.onExpandedChange).toHaveBeenCalledWith("docs", true);
    await expect(canvas.getByText("Loading…")).toBeVisible();
    await userEvent.click(canvas.getByText("empty"));
    await expect(canvas.getByText("Empty")).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: "Refresh" }));
    await expect(args.onReload).toHaveBeenCalled();
  },
};

export const SearchResults: Story = {
  args: { query: "sess", matches: { query: "sess", files: matches } },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByRole("textbox")).toHaveValue("sess");
    await userEvent.click(canvas.getByText("session.md"));
    await expect(args.onOpen).toHaveBeenCalledWith("session.md");
  },
};

export const NothingFound: Story = {
  args: { query: "zzz", matches: { query: "zzz", files: [] } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No files found")).toBeVisible();
  },
};

export const FolderNotRead: Story = {
  args: {
    expandedPaths: new Set(["docs"]),
    folderErrors: new Map([["docs", "Permission denied"]]),
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Permission denied")).toBeVisible();
  },
};

export const Loading: Story = {
  args: { entries: undefined, isReloading: true },
};

export const NotLoaded: Story = {
  args: { entries: undefined, error: "No such folder" },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("No such folder")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: /again|retry/i }));
    await expect(args.onReload).toHaveBeenCalled();
  },
};

export const ComputerTooOld: Story = {
  args: {
    entries: undefined,
    cannotOpen: "Update AI Leash on studio-laptop to see its files.",
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No files to show")).toBeVisible();
    await expect(canvas.queryByRole("textbox")).toBeNull();
  },
};
