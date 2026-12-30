import type { ThreadAttentionKind } from "@ai-leash/core/workspace";
import { Button } from "@astryxdesign/core/Button";
import { SideNav, SideNavItem } from "@astryxdesign/core/SideNav";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  Bot,
  FileDiff,
  Globe,
  MessageCircle,
  SquareTerminal,
} from "lucide-react";
import { useState } from "react";
import { expect } from "storybook/test";
import {
  ExpandNavPanelButton,
  OpenTabButton,
  SidePanelToggle,
} from "./bandButtons";
import { NoTabsState, WelcomeState } from "./CentreStates";
import { Pane } from "./Pane";
import { useNavPanelCollapse } from "./panes";
import { SidePanel } from "./SidePanel";
import { TabPicker, type TabTool } from "./TabPicker";
import { TopBand } from "./TopBand";
import { WorkspaceShell } from "./WorkspaceShell";

const TOOLS: TabTool[] = [
  {
    id: "diff",
    label: "Changes",
    hint: "What this thread changed",
    icon: FileDiff,
    keys: "ctrl+shift+g",
  },
  {
    id: "terminal",
    label: "Terminal",
    hint: "A shell in the project",
    icon: SquareTerminal,
  },
  {
    id: "subagents",
    label: "Sub-agents",
    hint: "What runs under this thread",
    icon: Bot,
    runningCount: 2,
  },
  {
    id: "sidethread",
    label: "Side thread",
    hint: "Ask without interrupting",
    icon: MessageCircle,
    isDisabled: true,
  },
  {
    id: "preview",
    label: "Preview",
    hint: "A page of the project",
    icon: Globe,
  },
];

function CollapseToggle() {
  const collapse = useNavPanelCollapse();
  return (
    <Button
      label="Toggle nav panel"
      onClick={() => collapse.onCollapsedChange(!collapse.isCollapsed)}
    />
  );
}

// The shell with stand-ins in its slots: see Nav/NavPanel for the real one.
function Demo({
  centre: centreKind = "welcome",
  hasBuildFrame = false,
  attention,
}: {
  centre?: "welcome" | "no-tabs";
  hasBuildFrame?: boolean;
  attention?: ThreadAttentionKind;
}) {
  const [isPanelOpen, setPanelOpen] = useState(true);
  const [said, setSaid] = useState("nothing");
  return (
    <WorkspaceShell
      hasBuildFrame={hasBuildFrame}
      navPanel={
        <SideNav aria-label="Threads">
          <SideNavItem label="A thread" />
        </SideNav>
      }
      centre={
        <Pane
          band={
            <TopBand
              start={
                <>
                  <ExpandNavPanelButton shortcut="Ctrl+B" />
                  <Text>Last: {said}</Text>
                </>
              }
              end={
                <>
                  <CollapseToggle />
                  <SidePanelToggle
                    isOpen={isPanelOpen}
                    onOpenChange={setPanelOpen}
                    shortcut="Ctrl+J"
                    attention={attention}
                  />
                </>
              }
            />
          }
        >
          {centreKind === "welcome" ? (
            <WelcomeState
              onAddProject={() => setSaid("add project")}
              onNewThread={() => setSaid("new thread")}
            />
          ) : (
            <NoTabsState />
          )}
        </Pane>
      }
      sidePanel={
        isPanelOpen && (
          <SidePanel>
            <Pane
              band={
                <TopBand
                  start={<OpenTabButton onClick={() => setSaid("+")} />}
                />
              }
            >
              <TabPicker tools={TOOLS} onPick={(id) => setSaid(`pick ${id}`)} />
            </Pane>
          </SidePanel>
        )
      }
    />
  );
}

const meta = {
  title: "Shell/WorkspaceShell",
  component: Demo,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

// The nav panel collapses from anywhere under the shell, and the button that
// brings it back leads the centre's band only then; a closed side panel is
// gone.
export const Welcome: Story = {
  play: async ({ canvas, userEvent }) => {
    const expand = () =>
      canvas.queryByRole("button", { name: "Expand nav panel" });
    await expect(expand()).not.toBeInTheDocument();
    await userEvent.click(
      canvas.getByRole("button", { name: "Toggle nav panel" }),
    );
    const button = expand();
    if (!button) throw new Error("no button to expand the nav panel");
    await userEvent.click(button);
    await expect(expand()).not.toBeInTheDocument();

    await userEvent.click(canvas.getByRole("button", { name: "New thread" }));
    await expect(canvas.getByText("Last: new thread")).toBeInTheDocument();

    await userEvent.click(
      canvas.getByRole("button", { name: "Close side panel (Ctrl+J)" }),
    );
    await expect(
      canvas.queryByRole("listbox", { name: "Open a tab" }),
    ).not.toBeInTheDocument();
    await userEvent.click(
      canvas.getByRole("button", { name: "Open side panel (Ctrl+J)" }),
    );
  },
};

// A thread in the closed side panel waits for the user: the panel's button
// says so, until the panel is open.
export const ClosedPanelNeedsAttention: Story = {
  args: { attention: "approval" },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Close side panel (Ctrl+J)" }),
    );
    await userEvent.click(
      canvas.getByRole("button", {
        name: "Open side panel (Ctrl+J): Needs approval",
      }),
    );
    await expect(
      canvas.getByRole("button", { name: "Close side panel (Ctrl+J)" }),
    ).toBeInTheDocument();
  },
};

// The tab chooser is one tab stop; a tool that can't be used now is passed
// over, and the resize handle takes the arrows.
export const TabChooser: Story = {
  args: { centre: "no-tabs", hasBuildFrame: true },
  play: async ({ canvas, userEvent }) => {
    const row = (name: RegExp) => canvas.getByRole("option", { name });
    canvas.getByRole("button", { name: "Open tab" }).focus();
    await userEvent.tab();
    await expect(row(/Changes/)).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(canvas.getByText("Last: pick terminal")).toBeInTheDocument();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect(row(/Preview/)).toHaveFocus();
    await expect(row(/Side thread/)).toHaveAttribute("aria-disabled", "true");
    await userEvent.tab();
    await expect(document.activeElement?.getAttribute("role")).not.toBe(
      "option",
    );
    await expect(
      canvas.getByRole("separator", { name: "Resize side panel" }),
    ).toBeInTheDocument();
  },
};
