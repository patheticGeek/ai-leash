import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Button } from "@astryxdesign/core/Button";
import { SideNav, SideNavSection } from "@astryxdesign/core/SideNav";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import { AtSign, Check, MessageSquare, Trash2 } from "lucide-react";
import { useState } from "react";
import { expect, waitFor, within } from "storybook/test";
import MetaText from "./MetaText";
import { RowList, type RowListRow } from "./RowList";

const styles = stylex.create({
  nav: { width: "18rem" },
});

const THREADS = [
  { id: "t1", label: "Audit the nav panel rows", age: "5m" },
  { id: "t2", label: "Fix the login redirect", age: "2h" },
  { id: "t3", label: "Review the board PR", age: "3d" },
  { id: "t4", label: "Refactor the settings page", age: "1w" },
];

// A thread list as the nav panel shows it, with a button before and after it
// to Tab in from and out to, and a line naming the last row opened.
// With `isDeleteConfirmed`, Delete asks first, in an AlertDialog.
function ThreadList({
  isDeleteConfirmed = false,
}: {
  isDeleteConfirmed?: boolean;
}) {
  const [threads, setThreads] = useState(THREADS);
  const [confirming, setConfirming] = useState<string | null>(null);
  const remove = (id: string) =>
    setThreads((all) => all.filter((t) => t.id !== id));
  const [opened, setOpened] = useState("none");
  const [done, setDone] = useState<string[]>([]);
  const rows: RowListRow[] = threads.map((thread) => ({
    id: thread.id,
    label: thread.label,
    icon: MessageSquare,
    endContent: <MetaText color="secondary">{thread.age}</MetaText>,
    actions: [
      {
        id: "done",
        label: done.includes(thread.id) ? "Mark as not done" : "Mark as done",
        icon: Check,
        isInline: true,
        onSelect: () =>
          setDone((ids) =>
            ids.includes(thread.id)
              ? ids.filter((id) => id !== thread.id)
              : [...ids, thread.id],
          ),
      },
      {
        id: "mention",
        label: "Mention in thread",
        icon: AtSign,
        onSelect: () => setOpened(`mention ${thread.label}`),
      },
      {
        id: "delete",
        label: "Delete thread",
        icon: Trash2,
        isDestructive: true,
        isSeparated: true,
        shortcut: "Delete",
        onSelect: () =>
          isDeleteConfirmed ? setConfirming(thread.id) : remove(thread.id),
      },
    ],
  }));
  return (
    <VStack gap={2}>
      <SideNav xstyle={styles.nav}>
        <Button variant="ghost" label="Search" />
        <SideNavSection title="Threads">
          <RowList
            label="Threads"
            menuLabel="Thread options"
            rows={rows}
            selectedId="t2"
            onActivate={(id) =>
              setOpened(threads.find((t) => t.id === id)?.label ?? id)
            }
          />
        </SideNavSection>
        <Button variant="ghost" label="New thread" />
      </SideNav>
      <Text type="supporting">Opened: {opened}</Text>
      <AlertDialog
        isOpen={confirming !== null}
        onOpenChange={(open) => {
          if (!open) setConfirming(null);
        }}
        title="Delete this thread?"
        description="Its transcript is deleted too."
        actionLabel="Delete"
        onAction={() => {
          if (confirming) remove(confirming);
          setConfirming(null);
        }}
      />
    </VStack>
  );
}

const meta = {
  title: "UI/RowList",
  component: ThreadList,
} satisfies Meta<typeof ThreadList>;

export default meta;
type Story = StoryObj<typeof meta>;

// The menu that has focus: a keyboard-opened menu focuses its first item.
// (Closed menus stay in the DOM, so `findByRole("menu")` can't tell.)
async function focusedMenu(): Promise<HTMLElement> {
  return waitFor(() => {
    const menu = document.activeElement?.closest<HTMLElement>('[role="menu"]');
    if (!menu) throw new Error("no menu has focus");
    return menu;
  });
}

function option(canvas: ReturnType<typeof within>, name: string) {
  return canvas.getByRole("option", { name: new RegExp(name) });
}

// One tab stop: Tab enters at the selected thread and the next Tab leaves the
// list, past every row's ⋯ and inline button. Shift+Tab comes back to it.
export const Threads: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await expect(canvas.getByRole("button", { name: "Search" })).toHaveFocus();
    await userEvent.tab();
    await expect(option(canvas, "Fix the login redirect")).toHaveFocus();
    await expect(option(canvas, "Fix the login redirect")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await userEvent.tab();
    await expect(
      canvas.getByRole("button", { name: "New thread" }),
    ).toHaveFocus();
    await userEvent.tab({ shift: true });
    await expect(option(canvas, "Fix the login redirect")).toHaveFocus();
  },
};

// ↑↓ move between rows, Home and End to the ends; typing a letter jumps to the
// next row starting with it; Enter opens the row.
export const ArrowsTypeaheadAndEnter: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.keyboard("{ArrowDown}");
    await expect(option(canvas, "Review the board PR")).toHaveFocus();
    await userEvent.keyboard("{End}");
    await expect(option(canvas, "Refactor the settings page")).toHaveFocus();
    await userEvent.keyboard("{Home}");
    await expect(option(canvas, "Audit the nav panel rows")).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}");
    await expect(option(canvas, "Audit the nav panel rows")).toHaveFocus();
    await userEvent.keyboard("r");
    await expect(option(canvas, "Review the board PR")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(
      canvas.getByText("Opened: Review the board PR"),
    ).toBeInTheDocument();
    // Tab out and back in: the selected row again.
    await userEvent.tab();
    await userEvent.tab({ shift: true });
    await expect(option(canvas, "Fix the login redirect")).toHaveFocus();
  },
};

// Shift+F10 opens the row's menu with every action, the inline "Mark as
// done" included; Esc closes it and focus is back on the row.
export const MenuFromKeyboard: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await userEvent.tab();
    const row = option(canvas, "Fix the login redirect");
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    const menu = await focusedMenu();
    const items = within(menu)
      .getAllByRole("menuitem")
      .map((item) => item.textContent);
    await expect(items).toEqual([
      "Mark as done",
      "Mention in thread",
      expect.stringContaining("Delete thread"),
    ]);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(row).toHaveFocus());
  },
};

// Deleting the focused row from its menu moves focus to the next row; the
// last row's delete moves it to the one before.
export const DeleteKeepsFocus: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await focusedMenu();
    // The last item, Delete thread.
    await userEvent.keyboard("{End}{Enter}");
    await waitFor(() =>
      expect(canvas.queryByText("Fix the login redirect")).toBeNull(),
    );
    await waitFor(() =>
      expect(option(canvas, "Review the board PR")).toHaveFocus(),
    );

    await userEvent.keyboard("{End}");
    await userEvent.keyboard("{ContextMenu}");
    await focusedMenu();
    await userEvent.keyboard("{End}{Enter}");
    await waitFor(() =>
      expect(option(canvas, "Review the board PR")).toHaveFocus(),
    );
  },
};

// Delete asks first. Cancelling the dialog puts focus back on the row (Astryx's
// focus return); confirming deletes the row, and focus moves to the next one
// once the dialog has closed.
export const DeleteAfterConfirm: Story = {
  args: { isDeleteConfirmed: true },
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await userEvent.tab();
    const row = option(canvas, "Fix the login redirect");
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await focusedMenu();
    await userEvent.keyboard("{End}{Enter}");
    const dialog = await within(document.body).findByRole("alertdialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Cancel" }),
    );
    await waitFor(() => expect(row).toHaveFocus());

    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await focusedMenu();
    await userEvent.keyboard("{End}{Enter}");
    const again = await within(document.body).findByRole("alertdialog");
    await userEvent.click(
      within(again).getByRole("button", { name: "Delete" }),
    );
    await waitFor(() => expect(row).not.toBeInTheDocument());
    await waitFor(() =>
      expect(option(canvas, "Review the board PR")).toHaveFocus(),
    );
  },
};
