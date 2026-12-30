import type { Action } from "@ai-leash/core/types";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { expect, waitFor } from "storybook/test";
import { ActionsPanel } from "./ActionsPanel";

const styles = stylex.create({
  panel: { width: "24rem", height: "22rem" },
});

const ACTIONS: Action[] = [
  {
    id: "dev",
    name: "dev",
    command: "pnpm dev",
    run: { terminalId: "r1", status: "running", startedAt: 1766700000 },
  },
  { id: "test", name: "test", command: "pnpm test --watch" },
  {
    id: "lint",
    name: "lint",
    command: "pnpm lint",
    run: {
      terminalId: "r2",
      status: "exited",
      exitCode: 1,
      startedAt: 1766700000,
      endedAt: 1766700060,
    },
  },
];

function Demo({
  initial,
  isRefused = false,
}: {
  initial: Action[];
  isRefused?: boolean;
}) {
  const [actions, setActions] = useState(initial);
  const [last, setLast] = useState("none");
  return (
    <VStack gap={2}>
      <VStack xstyle={styles.panel}>
        <ActionsPanel
          actions={actions}
          hasProject
          onRetry={() => setLast("retry")}
          onToggle={(a) => setLast(`toggle ${a.id}`)}
          onOpenOutput={(a) => setLast(`output ${a.id}`)}
          onSave={async (id, name, command) => {
            if (isRefused) throw new Error("It can't be saved.");
            setActions((all) =>
              id
                ? all.map((a) => (a.id === id ? { ...a, name, command } : a))
                : [...all, { id: name, name, command }],
            );
          }}
          onDelete={(a) => setActions((all) => all.filter((x) => x !== a))}
        />
      </VStack>
      <Text type="supporting">Last: {last}</Text>
    </VStack>
  );
}

const meta = {
  title: "Panels/ActionsPanel",
  component: Demo,
  args: { initial: ACTIONS },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

function openMenu(): HTMLElement {
  const menu = document.activeElement?.closest<HTMLElement>('[role="menu"]');
  if (!menu) throw new Error("no menu has focus");
  return menu;
}

// The rows are one tab stop, then Add action. Enter shows a row's output,
// Run is in its menu, and Edit's form gives focus back to its row.
export const Keyboard: Story = {
  play: async ({ canvas, userEvent }) => {
    const row = (name: string) =>
      canvas.getByRole("option", { name: new RegExp(name) });
    await userEvent.tab();
    await expect(row("pnpm dev")).toHaveFocus();
    await userEvent.tab();
    await expect(
      canvas.getByRole("button", { name: "Add action" }),
    ).toHaveFocus();
    await userEvent.tab({ shift: true });
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(canvas.getByText("Last: output test")).toBeInTheDocument();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    const menu = await waitFor(openMenu);
    await expect(menu.textContent).toContain("Run action");
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Last: toggle test")).toBeInTheDocument();
    await waitFor(() => expect(row("pnpm test")).toHaveFocus());

    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await waitFor(openMenu);
    await userEvent.keyboard("e{Enter}");
    const name = await canvas.findByLabelText("Name");
    await waitFor(() => expect(name).toHaveValue("test"));
    await userEvent.clear(name);
    await userEvent.type(name, "unit{Enter}");
    await waitFor(() => expect(row("unit")).toHaveFocus());
  },
};

// Add action's form: Enter adds, Esc closes it, and focus returns to Add
// action either way.
export const AddAction: Story = {
  args: { initial: [] },
  play: async ({ canvas, userEvent }) => {
    const add = () => canvas.getByRole("button", { name: "Add action" });
    await userEvent.tab();
    await expect(add()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(canvas.getByLabelText("Name")).toHaveFocus());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(add()).toHaveFocus());
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(canvas.getByLabelText("Name")).toHaveFocus());
    await userEvent.keyboard("dev{Tab}pnpm dev{Enter}");
    await expect(
      await canvas.findByRole("option", { name: /pnpm dev/ }),
    ).toBeInTheDocument();
    await waitFor(() => expect(add()).toHaveFocus());
  },
};

// What couldn't be saved stays in the form.
export const Refused: Story = {
  args: { isRefused: true },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Add action" }));
    const name = await canvas.findByLabelText("Name");
    await userEvent.type(name, "build");
    await userEvent.type(canvas.getByLabelText("Command"), "make{Enter}");
    await expect(canvas.getByLabelText("Name")).toHaveValue("build");
    await expect(canvas.getByLabelText("Command")).toHaveValue("make");
  },
};
