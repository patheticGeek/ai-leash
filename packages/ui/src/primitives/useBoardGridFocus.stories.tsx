import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import { ArrowRightLeft, FolderOpen, Play } from "lucide-react";
import { useState } from "react";
import { expect, waitFor } from "storybook/test";
import MetaText from "./MetaText";
import { RowFrame } from "./RowFrame";
import { rowFocusStyles } from "./rowActions";
import { useBoardGridFocus } from "./useBoardGridFocus";

const styles = stylex.create({
  column: { width: "13rem" },
});

const COLUMNS = [
  { id: "backlog", label: "Backlog" },
  { id: "todo", label: "To do" },
  { id: "progress", label: "In progress" },
  { id: "done", label: "Done" },
];

const TASKS: Record<string, { title: string; status: string }> = {
  "T-1": { title: "Write the release notes", status: "backlog" },
  "T-2": { title: "Add a dark app icon", status: "backlog" },
  "T-3": { title: "Profile the transcript", status: "backlog" },
  "T-4": { title: "Keyboard for the board", status: "progress" },
  "T-5": { title: "Lists and keyboard guide", status: "progress" },
  "T-6": { title: "Ship the shared UI package", status: "done" },
};

// A four-column board with ragged columns ("To do" is empty), each card with
// an inline Start button and a menu.
function Board() {
  const [opened, setOpened] = useState("none");
  const columns = COLUMNS.map((column) => ({
    ...column,
    cardIds: Object.keys(TASKS).filter((id) => TASKS[id]?.status === column.id),
  }));
  const grid = useBoardGridFocus({ columns, onActivate: setOpened });
  return (
    <VStack gap={3}>
      <HStack gap={3} vAlign="start" {...grid.boardProps} aria-label="Board">
        {columns.map((column) => (
          <VStack key={column.id} gap={2} xstyle={styles.column}>
            <Heading level={3}>{column.label}</Heading>
            <VStack gap={2} {...grid.getColumnProps(column.id)}>
              {column.cardIds.map((id) => {
                const task = TASKS[id];
                if (!task) return null;
                return (
                  <RowFrame
                    key={id}
                    rowId={id}
                    menuLabel="Task actions"
                    actions={[
                      {
                        id: "start",
                        label: "Start",
                        icon: Play,
                        isInline: true,
                        onSelect: () => setOpened(`start ${id}`),
                      },
                      {
                        id: "open",
                        label: "Open",
                        icon: FolderOpen,
                        onSelect: () => setOpened(id),
                      },
                      {
                        id: "move",
                        label: "Move to",
                        icon: ArrowRightLeft,
                        isSeparated: true,
                        onSelect() {},
                        items: COLUMNS.filter((c) => c.id !== task.status).map(
                          (c) => ({
                            id: c.id,
                            label: c.label,
                            onSelect() {},
                          }),
                        ),
                      },
                    ]}
                  >
                    {({ actions, revealProps }) => (
                      <Card
                        padding={3}
                        {...revealProps}
                        {...grid.getCardProps(id, {
                          label: task.title,
                          hasMenu: true,
                        })}
                        aria-label={`${id}: ${task.title}`}
                        xstyle={rowFocusStyles.ring}
                        onClick={() => setOpened(id)}
                      >
                        <VStack gap={2}>
                          <HStack hAlign="between" vAlign="center">
                            <MetaText color="secondary">{id}</MetaText>
                            {actions}
                          </HStack>
                          <Text>{task.title}</Text>
                        </VStack>
                      </Card>
                    )}
                  </RowFrame>
                );
              })}
            </VStack>
          </VStack>
        ))}
      </HStack>
      <Text type="supporting">Opened: {opened}</Text>
    </VStack>
  );
}

const meta = {
  title: "UI/BoardGridFocus",
  component: Board,
} satisfies Meta<typeof Board>;

export default meta;
type Story = StoryObj<typeof meta>;

// One tab stop for the board. ↓ moves down a column; → skips the empty "To
// do" and lands on the same row of "In progress", or its last card; ← comes
// back; End goes to the column's last card. Enter opens a card; Shift+F10
// opens its menu with the inline Start in it too.
export const FourColumns: Story = {
  play: async ({ canvas, userEvent }) => {
    const card = (id: string) =>
      canvas.getByRole("option", { name: new RegExp(`^${id}:`) });
    await userEvent.tab();
    await expect(card("T-1")).toHaveFocus();
    await userEvent.tab({ shift: true });
    await expect(card("T-1")).not.toHaveFocus();
    await userEvent.tab();
    await userEvent.keyboard("{ArrowDown}");
    await expect(card("T-2")).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await expect(card("T-5")).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await expect(card("T-6")).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    await expect(card("T-1")).toHaveFocus();
    await userEvent.keyboard("{End}");
    await expect(card("T-3")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect(card("T-3")).toHaveFocus();
    await expect(card("T-3")).toHaveAttribute("aria-posinset", "3");
    await expect(
      canvas.getByRole("listbox", { name: "In progress" }),
    ).toBeInTheDocument();

    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Opened: T-3")).toBeInTheDocument();

    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    const menu = await waitFor(() => {
      const found =
        document.activeElement?.closest<HTMLElement>('[role="menu"]');
      if (!found) throw new Error("no menu has focus");
      return found;
    });
    await expect(menu.textContent).toContain("Start");
    await expect(menu.textContent).toContain("Move to");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(card("T-3")).toHaveFocus());
  },
};
