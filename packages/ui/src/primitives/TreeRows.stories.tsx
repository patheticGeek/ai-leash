import { Button } from "@astryxdesign/core/Button";
import { SideNav, SideNavSection } from "@astryxdesign/core/SideNav";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import {
  AtSign,
  Bot,
  Folder,
  FolderMinus,
  LayoutDashboard,
  MessageSquare,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { expect, waitFor } from "storybook/test";
import MetaText from "./MetaText";
import { type TreeRowNode, TreeRows } from "./TreeRows";

const styles = stylex.create({
  nav: { width: "18rem" },
});

function threadActions(remove: () => void) {
  return [
    { id: "mention", label: "Mention in thread", icon: AtSign, onSelect() {} },
    {
      id: "delete",
      label: "Delete thread",
      icon: Trash2,
      isDestructive: true,
      isSeparated: true,
      onSelect: remove,
    },
  ];
}

// The nav panel: projects → Overview and threads → sub-agents. "website"
// loads its threads the first time it's opened.
function NavTree() {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    new Set(["ai-leash"]),
  );
  const [removed, setRemoved] = useState<string[]>([]);
  const [opened, setOpened] = useState("none");
  const [websiteThreads, setWebsiteThreads] = useState<TreeRowNode[]>();
  const remove = (id: string) => () => setRemoved((ids) => [...ids, id]);
  const thread = (
    id: string,
    label: string,
    age: string,
    children?: TreeRowNode[],
  ): TreeRowNode => ({
    id,
    label,
    icon: MessageSquare,
    menuLabel: "Thread options",
    endContent: <MetaText color="secondary">{age}</MetaText>,
    actions: threadActions(remove(id)),
    children,
  });
  const keep = (nodes: TreeRowNode[]) =>
    nodes.filter((node) => !removed.includes(node.id));
  const nodes: TreeRowNode[] = [
    {
      id: "ai-leash",
      label: "ai-leash",
      icon: Folder,
      menuLabel: "Project options",
      actions: [
        {
          id: "remove",
          label: "Remove project",
          icon: FolderMinus,
          isDestructive: true,
          onSelect() {},
        },
      ],
      children: keep([
        { id: "ai-leash/overview", label: "Overview", icon: LayoutDashboard },
        thread("t1", "Audit the nav panel rows", "5m"),
        thread("t2", "Fix the login redirect", "2h", [
          {
            id: "t2/a1",
            label: "Explore the auth flow",
            icon: Bot,
            endContent: <MetaText color="secondary">1m</MetaText>,
          },
          { id: "t2/a2", label: "Write the redirect test", icon: Bot },
        ]),
        thread("t3", "Review the board PR", "3d"),
      ]),
    },
    {
      id: "website",
      label: "website",
      icon: Folder,
      hasChildren: true,
      children: websiteThreads,
    },
  ];
  const onExpandedChange = (id: string, isExpanded: boolean) => {
    if (id === "website" && isExpanded && !websiteThreads) {
      setWebsiteThreads([thread("w1", "Write the release notes", "1w")]);
    }
    setExpanded((ids) => {
      const next = new Set(ids);
      if (isExpanded) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  return (
    <VStack gap={2}>
      <SideNav xstyle={styles.nav}>
        <Button variant="ghost" label="Search" />
        <SideNavSection title="Projects">
          <TreeRows
            label="Projects"
            nodes={nodes}
            expandedIds={expanded}
            onExpandedChange={onExpandedChange}
            selectedId="t1"
            onActivate={(id) => {
              // A project's row folds it; any other opens it.
              if (id === "ai-leash" || id === "website") {
                onExpandedChange(id, !expanded.has(id));
              } else {
                setOpened(id);
              }
            }}
          />
        </SideNavSection>
        <Button variant="ghost" label="New thread" />
      </SideNav>
      <Text type="supporting">Opened: {opened}</Text>
    </VStack>
  );
}

const meta = {
  title: "UI/TreeRows",
  component: NavTree,
} satisfies Meta<typeof NavTree>;

export default meta;
type Story = StoryObj<typeof meta>;

// One tab stop, at the selected thread. ← goes to its project, ← again folds
// the project, → unfolds it and → once more goes to its first row. On a
// thread with sub-agents, → opens it and → goes to the first sub-agent, at
// level 3.
export const NavPanel: Story = {
  play: async ({ canvas, userEvent }) => {
    const item = (name: string) =>
      canvas.getByRole("treeitem", { name: new RegExp(name) });
    await userEvent.tab();
    await userEvent.tab();
    await expect(item("Audit the nav panel rows")).toHaveFocus();
    await expect(item("Audit the nav panel rows")).toHaveAttribute(
      "aria-level",
      "2",
    );
    await userEvent.tab();
    await expect(
      canvas.getByRole("button", { name: "New thread" }),
    ).toHaveFocus();
    await userEvent.tab({ shift: true });
    await expect(item("Audit the nav panel rows")).toHaveFocus();

    await userEvent.keyboard("{ArrowLeft}");
    const project = item("ai-leash");
    await expect(project).toHaveFocus();
    await expect(project).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{ArrowLeft}");
    await waitFor(() =>
      expect(project).toHaveAttribute("aria-expanded", "false"),
    );
    await expect(canvas.queryByText("Audit the nav panel rows")).toBeNull();
    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() =>
      expect(project).toHaveAttribute("aria-expanded", "true"),
    );
    await userEvent.keyboard("{ArrowRight}");
    await expect(item("Overview")).toHaveFocus();

    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    const branch = item("Fix the login redirect");
    await expect(branch).toHaveFocus();
    await expect(branch).toHaveAttribute("aria-expanded", "false");
    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() =>
      expect(branch).toHaveAttribute("aria-expanded", "true"),
    );
    await userEvent.keyboard("{ArrowRight}");
    const agent = item("Explore the auth flow");
    await expect(agent).toHaveFocus();
    await expect(agent).toHaveAttribute("aria-level", "3");
    await expect(agent).toHaveAttribute("aria-posinset", "1");
    await expect(agent).toHaveAttribute("aria-setsize", "2");
    await userEvent.keyboard("{ArrowLeft}");
    await expect(branch).toHaveFocus();
  },
};

// A closed project loads its threads when → opens it; End reaches its
// thread, typeahead jumps back up, and Enter opens a thread.
export const LazyChildrenAndTypeahead: Story = {
  play: async ({ canvas, userEvent }) => {
    const item = (name: string) =>
      canvas.getByRole("treeitem", { name: new RegExp(name) });
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.keyboard("{End}");
    await expect(item("website")).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() =>
      expect(item("website")).toHaveAttribute("aria-expanded", "true"),
    );
    await userEvent.keyboard("{End}");
    await expect(item("Write the release notes")).toHaveFocus();
    await userEvent.keyboard("r");
    await expect(item("Review the board PR")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Opened: t3")).toBeInTheDocument();
  },
};

// What a file tree adds to its rows: a tone, a drop target, a name field in
// place of the name (whose keys stay its own), and a chevron for a branch
// whose click opens it.
function FileTreeRows() {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    new Set(["src"]),
  );
  const [isRenaming, setIsRenaming] = useState(false);
  const [name, setName] = useState("login.ts");
  return (
    <VStack gap={2}>
      <TreeRows
        label="Files"
        size="sm"
        nodes={[
          {
            id: "src",
            label: "src",
            tone: "warning",
            isDropTarget: true,
            hasToggle: true,
            children: [
              {
                id: "login",
                label: name,
                tone: "warning",
                field: isRenaming ? (
                  <TextInput
                    label="Rename login.ts"
                    isLabelHidden
                    size="sm"
                    value={name}
                    onChange={setName}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") setIsRenaming(false);
                    }}
                  />
                ) : undefined,
              },
              { id: "ignored", label: "dist", tone: "disabled" },
            ],
          },
        ]}
        expandedIds={expanded}
        onExpandedChange={(id, isExpanded) =>
          setExpanded(new Set(isExpanded ? [id] : []))
        }
        onActivate={(id) => id === "login" && setIsRenaming(true)}
      />
    </VStack>
  );
}

export const FieldToneAndToggle: Story = {
  render: () => <FileTreeRows />,
  play: async ({ canvas, userEvent }) => {
    const item = (name: string) =>
      canvas.getByRole("treeitem", { name: new RegExp(name) });
    await userEvent.tab();
    await expect(item("src")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    const field = await canvas.findByRole("textbox");
    await userEvent.click(field);
    // The list's own typeahead and arrows leave the field alone.
    await userEvent.keyboard("{End}x");
    await expect(field).toHaveFocus();
    await expect(field).toHaveValue("login.tsx");
    await userEvent.keyboard("{Enter}");
    await expect(item("login.tsx")).toBeInTheDocument();
  },
};
