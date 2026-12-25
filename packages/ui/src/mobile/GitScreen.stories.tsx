import type { HostWorktree } from "@ai-leash/core/host";
import type { GitBranch } from "@ai-leash/core/types";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen, waitFor, within } from "storybook/test";
import { GitScreen, type GitScreenProps } from "./GitScreen";
import { connection, phone, rowOf, useSheets } from "./storyFixtures";

const branches: GitBranch[] = [
  { name: "main", isCurrent: true },
  { name: "task/12-login-redirect", isCurrent: false },
  { name: "dark-theme", isCurrent: false },
];
const FOLDER = "/home/sam/website.worktrees";
const worktrees: HostWorktree[] = [
  {
    path: "/home/sam/website",
    branch: "main",
    isPrimary: true,
    isCurrent: true,
  },
  {
    path: `${FOLDER}/task-12`,
    branch: "task/12-login-redirect",
    isPrimary: false,
  },
  { path: `${FOLDER}/old`, branch: null, isPrimary: false },
];

const meta = {
  title: "Mobile/GitScreen",
  component: GitScreen,
  args: {
    connection,
    subtitle: "website",
    branches,
    worktrees,
    hasWorktrees: true,
    error: null,
    onReload: fn(),
    isReloading: false,
    onSwitch: fn(async () => {}),
    onCreateWorktree: fn(async () => {}),
    onDeleteBranch: fn(async () => null),
    onDeleteWorktree: fn(async () => null),
    onUseWorktree: fn(),
    suggestBranch: () => "brave-otter",
    sheet: null,
    onSheetChange: fn(),
    onBack: fn(),
    onRetry: fn(),
    onConnect: fn(),
  },
  decorators: [phone],
  render: Held,
} satisfies Meta<typeof GitScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

// The app keeps which sheet is open.
function Held(args: GitScreenProps) {
  const [sheet, setSheet] = useSheets(args.sheet, args.onSheetChange);
  return <GitScreen {...args} sheet={sheet} onSheetChange={setSheet} />;
}

const sheetOf = async (name: string) =>
  within(await screen.findByRole("dialog", { name }));
const isClosed = () =>
  waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
const row = (canvas: ReturnType<typeof within>, name: RegExp) =>
  canvas.getByRole("option", { name });

export const Branches: Story = {
  play: async ({ args, canvas, userEvent }) => {
    // It's checked out in another place already.
    const taken = row(canvas, /^task\/12/);
    await expect(
      within(taken).getByText("Checked out in task-12"),
    ).toBeVisible();
    await expect(taken).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(row(canvas, /^main/));
    await expect(args.onSwitch).not.toHaveBeenCalled();
    await userEvent.type(canvas.getByRole("textbox"), "DARK");
    await expect(canvas.getAllByRole("option")).toHaveLength(1);
    await userEvent.click(row(canvas, /^dark-theme/));
    await expect(args.onSwitch).toHaveBeenCalledWith("dark-theme", null);
  },
};

export const NotSwitched: Story = {
  args: {
    onSwitch: fn(async () => {
      throw new Error("Your local changes would be overwritten by checkout.");
    }),
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(row(canvas, /^dark-theme/));
    await expect(
      await canvas.findByText("Couldn't switch branch"),
    ).toBeVisible();
    await expect(
      canvas.getByText("Your local changes would be overwritten by checkout."),
    ).toBeVisible();
  },
};

export const NewBranch: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "New branch…" }));
    const sheet = await sheetOf("New branch");
    const create = sheet.getByRole("button", { name: "Create" });
    await expect(create).toHaveAttribute("aria-disabled", "true");
    const name = sheet.getByRole("textbox", { name: "Branch" });
    await userEvent.type(name, "main");
    await expect(
      sheet.getByText("There's a branch with that name."),
    ).toBeVisible();
    await userEvent.type(name, "-2");
    // What it's made off has a page of its own.
    await userEvent.click(rowOf(sheet, "Starts from: main"));
    await userEvent.click(
      (await sheetOf("Starts from")).getByRole("option", {
        name: "dark-theme",
      }),
    );
    await userEvent.click(
      (await sheetOf("New branch")).getByRole("button", { name: "Create" }),
    );
    await expect(args.onSwitch).toHaveBeenCalledWith("main-2", "dark-theme");
    await isClosed();
  },
};

const showWorktrees = async (
  canvas: ReturnType<typeof within>,
  userEvent: { click: (element: Element) => Promise<void> },
) => userEvent.click(canvas.getByRole("button", { name: "Worktrees" }));

export const Worktrees: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await showWorktrees(canvas, userEvent);
    await expect(canvas.getByText("No branch")).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Delete Main checkout" }),
    ).toBeNull();
    await userEvent.click(row(canvas, /^task-12/));
    await expect(args.onUseWorktree).toHaveBeenCalledWith(worktrees[1]);

    await userEvent.click(
      canvas.getByRole("button", { name: "New worktree…" }),
    );
    const sheet = await sheetOf("New worktree");
    await expect(sheet.getByRole("textbox", { name: "Branch" })).toHaveValue(
      "brave-otter",
    );
    await userEvent.click(
      sheet.getByRole("option", { name: "Use an existing branch" }),
    );
    await userEvent.click(
      (await sheetOf("Existing branch")).getByRole("option", {
        name: "dark-theme",
      }),
    );
    await userEvent.click(
      (await sheetOf("New worktree")).getByRole("button", { name: "Create" }),
    );
    await expect(args.onCreateWorktree).toHaveBeenCalledWith(
      "dark-theme",
      null,
    );
  },
};

// Asked once, and again when git says something would be lost.
export const ForcedDelete: Story = {
  args: {
    onDeleteWorktree: fn(async (_path: string, isForced: boolean) =>
      isForced ? null : "It contains modified or untracked files",
    ),
  },
  play: async ({ args, canvas, userEvent }) => {
    await showWorktrees(canvas, userEvent);
    await userEvent.click(
      canvas.getByRole("button", { name: "Delete task-12" }),
    );
    const dialog = within(await screen.findByRole("alertdialog"));
    await expect(dialog.getByText("Delete task-12?")).toBeVisible();
    await expect(dialog.getByText("This can't be undone.")).toBeVisible();
    await userEvent.click(dialog.getByRole("button", { name: "Delete" }));
    await expect(
      await dialog.findByText(
        "It contains modified or untracked files. Force deleting throws its changes away.",
      ),
    ).toBeVisible();
    await expect(args.onDeleteWorktree).toHaveBeenLastCalledWith(
      `${FOLDER}/task-12`,
      false,
    );
    await userEvent.click(dialog.getByRole("button", { name: "Force delete" }));
    await expect(args.onDeleteWorktree).toHaveBeenLastCalledWith(
      `${FOLDER}/task-12`,
      true,
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    // Tapped, the row itself did nothing.
    await expect(args.onUseWorktree).not.toHaveBeenCalled();
  },
};

// Nothing was refused: there's nothing to force.
export const NotDeleted: Story = {
  args: {
    onDeleteBranch: fn(async () => {
      throw new Error("The connection was lost.");
    }),
  },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Delete dark-theme" }),
    );
    const dialog = within(await screen.findByRole("alertdialog"));
    await userEvent.click(dialog.getByRole("button", { name: "Delete" }));
    await expect(
      await dialog.findByText("The connection was lost."),
    ).toBeVisible();
    await userEvent.click(dialog.getByRole("button", { name: "Delete" }));
    await expect(args.onDeleteBranch).toHaveBeenLastCalledWith(
      "dark-theme",
      false,
    );
  },
};

// A thread stays in its worktree; what's checked out there can change.
export const OfAThread: Story = {
  args: { hasWorktrees: false, subtitle: "Fix the login redirect loop" },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Branches")).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Worktrees" }),
    ).toBeNull();
  },
};

const READ_ONLY =
  "This phone can only read. Give it Read & write on studio-laptop, in Settings > Connectivity.";

export const ReadOnly: Story = {
  args: { cannotChange: READ_ONLY, onUseWorktree: undefined },
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByRole("button", { name: /^This phone can only read/ }),
    ).toBeVisible();
    await userEvent.click(row(canvas, /^dark-theme/));
    await expect(args.onSwitch).not.toHaveBeenCalled();
    await expect(canvas.queryByRole("button", { name: /^Delete/ })).toBeNull();
    await expect(canvas.queryByRole("button", { name: /^New/ })).toBeNull();
  },
};

export const NotARepository: Story = {
  args: { branches: null, worktrees: null },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Not a git repository")).toBeVisible();
    await expect(canvas.queryByRole("button", { name: /^New/ })).toBeNull();
  },
};

export const Loading: Story = {
  args: { branches: undefined, worktrees: undefined, isReloading: true },
};

export const ComputerTooOld: Story = {
  args: {
    branches: undefined,
    worktrees: undefined,
    cannotOpen:
      "Update AI Leash on studio-laptop to see its branches from here.",
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No branches to show")).toBeVisible();
  },
};
