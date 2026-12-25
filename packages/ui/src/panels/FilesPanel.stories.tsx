import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { expect, fireEvent, waitFor } from "storybook/test";
import { FilesPanel } from "./FilesPanel";
import type { FileEntry } from "./fileRows";

const styles = stylex.create({
  panel: { width: "20rem", height: "28rem" },
});

const file = (path: string, extra: Partial<FileEntry> = {}): FileEntry => ({
  path,
  name: path.slice(path.lastIndexOf("/") + 1),
  mentionPath: path.slice("/r/".length),
  isDir: false,
  canOpen: true,
  ...extra,
});

const folder = (path: string, children?: FileEntry[]): FileEntry =>
  file(path, { isDir: true, mentionPath: `${path.slice(3)}/`, children });

const SRC = [
  file("/r/src/app.ts", {
    tone: "warning",
    marker: { letter: "M", label: "Modified", tone: "warning" },
  }),
  file("/r/src/main.ts"),
];

function Demo() {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [src, setSrc] = useState<FileEntry[]>();
  const [root, setRoot] = useState([
    folder("/r/dist", []),
    file("/r/README.md"),
    file("/r/package.json"),
  ]);
  const [query, setQuery] = useState("");
  const [last, setLast] = useState("none");
  const entries = [
    { ...folder("/r/src", src), tone: "warning" as const },
    ...root,
  ];
  return (
    <VStack gap={2}>
      <VStack xstyle={styles.panel}>
        <FilesPanel
          rootPath="/r"
          entries={entries}
          expandedPaths={expanded}
          onExpandedChange={(path, isExpanded) => {
            setExpanded((all) => {
              const next = new Set(all);
              if (isExpanded) next.add(path);
              else next.delete(path);
              return next;
            });
            // Loads after a moment, showing "Loading…" until then.
            if (path === "/r/src") window.setTimeout(() => setSrc(SRC), 20);
          }}
          activePath="/r/README.md"
          query={query}
          onQueryChange={setQuery}
          matches={
            query
              ? {
                  query,
                  files: [...SRC, ...root]
                    .filter((f) => !f.isDir && f.name.includes(query))
                    .map((f) => ({
                      ...f,
                      folder: f.path.startsWith("/r/src/") ? "src" : "",
                    })),
                }
              : null
          }
          onOpen={(f) => setLast(`open ${f.name}`)}
          onMention={(f) => setLast(`mention ${f.mentionPath}`)}
          onReveal={(f) => setLast(`reveal ${f.name}`)}
          onRevealRoot={() => setLast("reveal root")}
          onCreate={async (parent, _isDir, name) => {
            const path = `${parent}/${name}`;
            setRoot((all) => [...all, file(path)]);
            return { isDone: true, path };
          }}
          onRename={async (f, name) => {
            if (name.includes("/")) return { isDone: false };
            const path = `/r/${name}`;
            setRoot((all) =>
              all.map((e) => (e.path === f.path ? file(path) : e)),
            );
            return { isDone: true, path };
          }}
          onMove={(path, to) => setLast(`move ${path} to ${to}`)}
          onTrash={(path) => {
            setLast(`trash ${path}`);
            setRoot((all) => all.filter((e) => e.path !== path));
          }}
          onReplace={() => {}}
          onCancelReplace={() => {}}
        />
      </VStack>
      <Text type="supporting">Last: {last}</Text>
    </VStack>
  );
}

const meta = {
  title: "Panels/FilesPanel",
  component: Demo,
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

type Canvas = Parameters<NonNullable<Story["play"]>>[0]["canvas"];
const row = (canvas: Canvas, name: string) =>
  canvas.getByRole("treeitem", { name: new RegExp(name) });

// The tree is one tab stop, entered at the open file. → opens a folder,
// which loads; Enter opens a file.
export const Keyboard: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await expect(canvas.getByLabelText("Search")).toHaveFocus();
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.tab();
    await expect(row(canvas, "README")).toHaveFocus();
    await userEvent.tab();
    await expect(document.body).toHaveFocus();
    await userEvent.tab({ shift: true });

    await userEvent.keyboard("{Home}");
    await expect(row(canvas, "src")).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() => expect(row(canvas, "app.ts")).toBeInTheDocument());
    await userEvent.keyboard("{ArrowRight}{Enter}");
    await expect(row(canvas, "app.ts")).toHaveFocus();
    await expect(canvas.getByText("Last: open app.ts")).toBeInTheDocument();
  },
};

// F2 puts a field over the name, with the name selected but not its
// extension; Esc cancels, Enter renames, and focus is back on the row either
// way. Delete trashes the file and focus moves to its neighbour.
export const RenameAndDelete: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(row(canvas, "README"));
    await userEvent.keyboard("{F2}");
    const field =
      await canvas.findByLabelText<HTMLInputElement>("Rename README.md");
    await expect(field).toHaveFocus();
    await expect(field.selectionEnd).toBe("README".length);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(row(canvas, "README")).toHaveFocus());

    await userEvent.keyboard("{F2}");
    await canvas.findByLabelText("Rename README.md");
    await userEvent.keyboard("GUIDE{Enter}");
    await waitFor(() => expect(canvas.queryByText("README.md")).toBeNull());
    await waitFor(() => expect(row(canvas, "GUIDE")).toHaveFocus());

    await userEvent.keyboard("{Delete}");
    await waitFor(() => expect(row(canvas, "package.json")).toHaveFocus());
    await expect(
      canvas.getByText("Last: trash /r/GUIDE.md"),
    ).toBeInTheDocument();
    await expect(canvas.queryByRole("treeitem", { name: /GUIDE/ })).toBeNull();
  },
};

// Rename from the row's menu, which names its key.
export const RenameFromMenu: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(row(canvas, "README"));
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await waitFor(() => {
      if (!document.activeElement?.closest('[role="menu"]')) {
        throw new Error("no menu has focus");
      }
    });
    await userEvent.keyboard("r{Enter}");
    const field = await canvas.findByLabelText("Rename README.md");
    await waitFor(() => expect(field).toHaveFocus());
  },
};

// Search: the matches are a list of their own, with their folder.
export const SearchMatches: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(canvas.getByLabelText("Search"), "main");
    const match = await canvas.findByRole("option", { name: /main\.ts/ });
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.tab();
    await expect(match).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Last: open main.ts")).toBeInTheDocument();
  },
};

// A drag moves a file into the folder under it, and never to where it is.
export const DragToFolder: Story = {
  play: async ({ canvas }) => {
    const dataTransfer = new DataTransfer();
    await fireEvent.dragStart(row(canvas, "README"), { dataTransfer });
    await fireEvent.dragOver(row(canvas, "dist"), { dataTransfer });
    await fireEvent.drop(row(canvas, "dist"), { dataTransfer });
    await waitFor(() =>
      expect(
        canvas.getByText("Last: move /r/README.md to /r/dist"),
      ).toBeInTheDocument(),
    );
  },
};
