import { Button } from "@astryxdesign/core/Button";
import { Item } from "@astryxdesign/core/Item";
import { VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import { ExternalLink, Square, Trash2 } from "lucide-react";
import { useState } from "react";
import { expect, waitFor } from "storybook/test";
import { RowFrame } from "./RowFrame";
import { rowFocusStyles } from "./rowActions";
import { useRowList } from "./useRowList";

const styles = stylex.create({
  list: { width: "22rem" },
});

const AGENTS = [
  {
    id: "a1",
    title: "Explore the auth flow",
    detail: "Running · sonnet · started 10:02",
    isRunning: true,
  },
  {
    id: "a2",
    title: "Write the redirect test",
    detail: "Finished · haiku · started 9:40",
    isRunning: false,
  },
  {
    id: "a3",
    title: "Profile the transcript",
    detail: "Failed · sonnet · started 9:12",
    isRunning: false,
  },
];

// Rows that aren't a `SideNavItem`: two-line Astryx `Item`s, as the side
// panel's Sub-agents tab draws them, on `useRowList` + `RowFrame`. A running
// row's Stop is an inline action, so it's also in the menu.
function SubAgentRows() {
  const [agents, setAgents] = useState(AGENTS);
  const [opened, setOpened] = useState("none");
  const list = useRowList({
    ids: agents.map((agent) => agent.id),
    selection: "selected",
    onActivate: setOpened,
  });
  return (
    <VStack gap={2} xstyle={styles.list}>
      <Button variant="ghost" label="Refresh" />
      <VStack {...list.listProps} aria-label="Sub-agents">
        {agents.map((agent, index) => (
          <RowFrame
            key={agent.id}
            rowId={agent.id}
            menuLabel="Sub-agent options"
            actions={[
              ...(agent.isRunning
                ? [
                    {
                      id: "stop",
                      label: "Stop sub-agent",
                      icon: Square,
                      isInline: true,
                      onSelect: () => setOpened(`stop ${agent.id}`),
                    },
                  ]
                : []),
              {
                id: "open",
                label: "Open its thread",
                icon: ExternalLink,
                onSelect: () => setOpened(agent.id),
              },
              {
                id: "delete",
                label: "Delete",
                icon: Trash2,
                isDestructive: true,
                isSeparated: true,
                onSelect: () =>
                  setAgents((all) => all.filter((a) => a.id !== agent.id)),
              },
            ]}
          >
            {({ actions, revealProps }) => (
              <Item
                {...revealProps}
                {...list.getRowProps(agent.id, {
                  label: agent.title,
                  posInSet: index + 1,
                  setSize: agents.length,
                  hasMenu: true,
                })}
                density="compact"
                xstyle={rowFocusStyles.ring}
                startContent={
                  <StatusDot
                    variant={agent.isRunning ? "accent" : "success"}
                    label={agent.isRunning ? "Running" : "Finished"}
                  />
                }
                label={agent.title}
                description={agent.detail}
                endContent={actions}
                onClick={() => setOpened(agent.id)}
              />
            )}
          </RowFrame>
        ))}
      </VStack>
      <Text type="supporting">Opened: {opened}</Text>
    </VStack>
  );
}

const meta = {
  title: "UI/useRowList",
  component: SubAgentRows,
} satisfies Meta<typeof SubAgentRows>;

export default meta;
type Story = StoryObj<typeof meta>;

// One tab stop over two-line rows; ↓ and Enter; Shift+F10 shows the inline
// Stop in the menu; deleting the last row from its menu moves focus up.
export const TwoLineRows: Story = {
  play: async ({ canvas, userEvent }) => {
    const row = (name: string) =>
      canvas.getByRole("option", { name: new RegExp(name) });
    await userEvent.tab();
    await userEvent.tab();
    await expect(row("Explore the auth flow")).toHaveFocus();
    await userEvent.tab();
    await expect(document.body).toHaveFocus();
    await userEvent.tab({ shift: true });
    await expect(row("Explore the auth flow")).toHaveFocus();

    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    const menu = await waitFor(() => {
      const found =
        document.activeElement?.closest<HTMLElement>('[role="menu"]');
      if (!found) throw new Error("no menu has focus");
      return found;
    });
    await expect(menu.textContent).toContain("Stop sub-agent");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(row("Explore the auth flow")).toHaveFocus());

    await userEvent.keyboard("{End}{Enter}");
    await expect(canvas.getByText("Opened: a3")).toBeInTheDocument();
    await userEvent.keyboard("{ContextMenu}");
    await waitFor(() => {
      if (!document.activeElement?.closest('[role="menu"]')) {
        throw new Error("no menu has focus");
      }
    });
    await userEvent.keyboard("{End}{Enter}");
    await waitFor(() => expect(row("Write the redirect test")).toHaveFocus());
  },
};
