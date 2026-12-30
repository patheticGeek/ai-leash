import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import {
  FileCode,
  FileDiff,
  FolderTree,
  Globe,
  MessageSquare,
  MessagesSquare,
  Pencil,
  SquareTerminal,
} from "lucide-react";
import { useState } from "react";
import { expect, screen, spyOn, waitFor } from "storybook/test";
import { type StripTab, TabStrip } from "./TabStrip";

const TABS: StripTab[] = [
  { id: "agent", title: "Agent", icon: MessageSquare, isShining: true },
  { id: "files", title: "Files", icon: FolderTree, isClosable: true },
  {
    id: "terminal",
    title: "Terminal",
    icon: SquareTerminal,
    iconTone: "warning",
    isClosable: true,
  },
  { id: "diff", title: "Diff", icon: FileDiff, count: 2, isClosable: true },
];

// Threads that wait for the user while another tab is in front.
const WAITING_TABS: StripTab[] = [
  {
    id: "agent",
    title: "Agent",
    icon: MessageSquare,
    isShining: true,
    attention: "approval",
  },
  { id: "files", title: "Files", icon: FolderTree, isClosable: true },
  {
    id: "side",
    title: "Side thread",
    icon: MessagesSquare,
    attention: "question",
    isClosable: true,
  },
];

function Demo({ initialTabs = TABS }: { initialTabs?: StripTab[] }) {
  const [tabs, setTabs] = useState(initialTabs);
  const [value, setValue] = useState("files");
  const [last, setLast] = useState("none");
  return (
    <VStack gap={2}>
      <Button label="Before" />
      <TabStrip
        label="Side panel tabs"
        tabs={tabs.map((tab) =>
          tab.id === "terminal"
            ? {
                ...tab,
                actions: [
                  {
                    id: "rename",
                    label: "Rename terminal…",
                    icon: Pencil,
                    onSelect: () => setLast("rename terminal"),
                  },
                ],
              }
            : tab,
        )}
        value={value}
        onSelect={setValue}
        onClose={(id) => {
          const rest = tabs.filter((t) => t.id !== id);
          setTabs(rest);
          setLast(`close ${id}`);
          if (id === value) setValue(rest[rest.length - 1]?.id ?? "");
        }}
      />
      <Button label="After" />
      <Text type="supporting">Last: {last}</Text>
    </VStack>
  );
}

const meta = {
  title: "Panels/TabStrip",
  component: Demo,
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

// One tab stop: Tab lands on the selected tab and the next Tab leaves the
// strip, never stopping on a close button. The arrows move between tabs.
export const OneTabStop: Story = {
  play: async ({ canvas, userEvent }) => {
    const tab = (name: RegExp) => canvas.getByRole("button", { name });
    await userEvent.tab();
    await userEvent.tab();
    await expect(tab(/Files/)).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await expect(tab(/Terminal/)).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(tab(/Terminal/)).toHaveAttribute("aria-current", "true"),
    );
    await userEvent.tab();
    await expect(canvas.getByRole("button", { name: "After" })).toHaveFocus();
  },
};

// Delete and Ctrl+W close the focused tab and focus goes on to the next
// selected one; the tab that can't be closed stays.
export const CloseFromTheKeyboard: Story = {
  play: async ({ canvas, userEvent }) => {
    const tab = (name: RegExp) => canvas.getByRole("button", { name });
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.keyboard("{Delete}");
    await expect(canvas.getByText("Last: close files")).toBeInTheDocument();
    await expect(canvas.queryByRole("button", { name: /Files/ })).toBeNull();
    await waitFor(() => expect(tab(/Diff/)).toHaveFocus());
    await userEvent.keyboard("{Control>}w{/Control}");
    await expect(canvas.getByText("Last: close diff")).toBeInTheDocument();
    await waitFor(() => expect(tab(/Terminal/)).toHaveFocus());
    await userEvent.keyboard("{ArrowLeft}{Delete}");
    await expect(tab(/Agent/)).toHaveFocus();
  },
};

// Shift+F10 opens the tab's own menu, which ends with Close.
export const Menu: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.keyboard("{ArrowRight}");
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await expect(
      await screen.findByRole("menuitem", { name: /Close/ }),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Last: rename terminal")).toBeInTheDocument();
  },
};

// A tab whose thread waits for the user says so in its name, also while it's
// focused or pointed at and its icon has given way to the ×.
export const NeedsAttention: Story = {
  args: { initialTabs: WAITING_TABS },
  play: async ({ canvas, userEvent }) => {
    const tab = (name: RegExp) => canvas.getByRole("button", { name });
    const waiting = /Has a question.*Side thread/;
    await expect(tab(/Needs approval.*Agent/)).toBeInTheDocument();
    await expect(tab(/Files/)).not.toHaveAccessibleName(/Needs|question/);
    const icon = () => tab(waiting).querySelector("svg");
    await expect(icon()).toHaveClass("lucide-question-mark");
    await userEvent.hover(tab(waiting));
    await expect(icon()).toHaveClass("lucide-x");
    await userEvent.unhover(tab(waiting));
    await expect(icon()).toHaveClass("lucide-question-mark");
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.keyboard("{ArrowRight}");
    await expect(tab(waiting)).toHaveFocus();
    await userEvent.keyboard("{Delete}");
    await expect(canvas.getByText("Last: close side")).toBeInTheDocument();
  },
};

const styles = stylex.create({ narrow: { width: "14rem" } });

function LoadingPage() {
  const [title, setTitle] = useState("Browser");
  return (
    <VStack gap={2} xstyle={styles.narrow}>
      <TabStrip
        label="Side panel tabs"
        hasScrollArrows={false}
        tabs={[
          { id: "files", title: "Files", icon: FolderTree, isClosable: true },
          { id: "diff", title: "Diff", icon: FileDiff, isClosable: true },
          { id: "page", title, icon: Globe, isClosable: true },
        ]}
        value="page"
        onSelect={() => {}}
        onClose={() => {}}
      />
      <Button label="Load" onClick={() => setTitle("Example Domain")} />
    </VStack>
  );
}

// The selected tab stays in view when its page's title makes it wider.
export const TitleThatGrows: Story = {
  render: () => <LoadingPage />,
  play: async ({ canvas, userEvent }) => {
    const reveal = spyOn(Element.prototype, "scrollIntoView");
    await userEvent.click(canvas.getByRole("button", { name: "Load" }));
    const tab = canvas.getByRole("button", { name: /Example Domain/ });
    await expect(reveal.mock.contexts).toEqual([tab]);
    reveal.mockRestore();
  },
};

const FILE_PATH = "src/cart/total.ts";
const FILE_TABS: StripTab[] = [
  { id: "files", title: "Files", icon: FolderTree, isClosable: true },
  {
    id: "file",
    title: "total.ts",
    tooltip: FILE_PATH,
    icon: FileCode,
    isClosable: true,
  },
];

// Hovering a file's tab shows its path, and its × says Close instead: one
// tooltip at a time. A tab with nothing more to say has none.
export const FilePathTooltip: Story = {
  args: { initialTabs: FILE_TABS },
  play: async ({ canvas, userEvent }) => {
    const tab = (name: RegExp) => canvas.getByRole("button", { name });
    const shown = () =>
      screen
        .queryAllByRole("tooltip", { hidden: true })
        .map((el) => el.textContent)
        .filter(Boolean);
    await userEvent.hover(tab(/total\.ts/));
    await waitFor(() => expect(shown()).toEqual([FILE_PATH]));
    const close = tab(/total\.ts/).querySelector(".lucide-x");
    await expect(close).not.toBeNull();
    await userEvent.hover(close as Element);
    await waitFor(() => expect(shown()).toEqual(["Close total.ts"]));
    await userEvent.hover(tab(/total\.ts/));
    await waitFor(() => expect(shown()).toEqual([FILE_PATH]));
    await userEvent.unhover(tab(/total\.ts/));
    await userEvent.hover(tab(/Files/));
    await expect(tab(/Files/)).not.toHaveAccessibleDescription();
  },
};

// A tab dragged from the other strip shows where it will land: a placeholder
// with its icon and title, which is no tab.
export const DropPlaceholder: Story = {
  render: () => (
    <TabStrip
      name="side"
      label="Side panel tabs"
      tabs={TABS}
      value="files"
      onSelect={() => {}}
      onClose={() => {}}
      placeholder={{ index: 1, title: "total.ts", icon: FileCode }}
    />
  ),
  play: async ({ canvas, canvasElement }) => {
    const strip = canvasElement.querySelector('[data-tab-strip="side"]');
    const inOrder = [
      ...(strip?.querySelectorAll("[data-tab-value], [data-tab-placeholder]") ??
        []),
    ].map((el) => el.getAttribute("data-tab-value") ?? el.textContent);
    await expect(inOrder).toEqual([
      "agent",
      "total.ts",
      "files",
      "terminal",
      "diff",
    ]);
    await expect(
      canvas.queryByRole("button", { name: /total\.ts/ }),
    ).toBeNull();
  },
};
