import type { Preferences } from "@ai-leash/core/types";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import { useRef, useState } from "react";
import { expect } from "storybook/test";
import { transcriptWidthStyles } from "../thread/transcriptWidth.stylex";
import {
  BinaryFileView,
  FileEditorFrame,
  type FileViewMode,
  MediaFileView,
} from "./FileView";

const styles = stylex.create({
  panel: { width: "26rem", height: "20rem" },
  // Wider than the narrowest transcript width, so its column shows.
  widePanel: { width: "70rem", height: "20rem" },
});

const SOURCE = "# Guide\n\nRead [the plan](./plan.md) first.\n";

function Demo({
  isDeleted = false,
  hasChanged = false,
  isWide = false,
  initialMode = "source",
  width,
}: {
  isDeleted?: boolean;
  hasChanged?: boolean;
  isWide?: boolean;
  initialMode?: FileViewMode;
  width?: Preferences["transcriptWidth"];
}) {
  const [mode, setMode] = useState<FileViewMode>(initialMode);
  const [last, setLast] = useState("none");
  const editorRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  return (
    <VStack gap={2}>
      <VStack xstyle={isWide ? styles.widePanel : styles.panel}>
        <FileEditorFrame
          name="GUIDE.md"
          content={SOURCE}
          preview="markdown"
          mode={mode}
          onModeChange={setMode}
          linkBase="/r"
          width={width}
          isDeleted={isDeleted}
          hasChanged={hasChanged}
          onSave={() => setLast("saved")}
          onOverwrite={() => setLast("overwritten")}
          onDiscard={() => setLast("discarded")}
          editorRef={editorRef}
          previewRef={previewRef}
        >
          {/* The app mounts its code editor here. */}
          <Text type="code">{SOURCE}</Text>
        </FileEditorFrame>
      </VStack>
      <Text type="supporting">Last: {last}</Text>
    </VStack>
  );
}

const meta = {
  title: "Panels/FileView",
  component: Demo,
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

// Tab reaches the Preview/Source switch, the arrows flip it, and Ctrl+S saves
// from anywhere in the file.
export const Keyboard: Story = {
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.queryByRole("group", { name: "Preview" })).toBeNull();
    await userEvent.tab();
    await userEvent.keyboard("{ArrowLeft}");
    await expect(
      await canvas.findByRole("heading", { name: "Guide" }),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Control>}s{/Control}");
    await expect(canvas.getByText("Last: saved")).toBeInTheDocument();
  },
};

export const Deleted: Story = {
  args: { isDeleted: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Deleted from disk")).toBeInTheDocument();
  },
};

// Something else wrote the file meanwhile: the user says which one it's to be.
export const Changed: Story = {
  args: { hasChanged: true },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText("Changed on disk")).toBeInTheDocument();
    const press = async (name: string) =>
      userEvent.click(canvas.getByRole("button", { name }));
    await press("Discard my edits");
    await expect(canvas.getByText("Last: discarded")).toBeInTheDocument();
    await press("Overwrite");
    await expect(canvas.getByText("Last: overwritten")).toBeInTheDocument();
  },
};

// In a wide pane the document is a centred column, as wide as the user's
// transcript, inside a scrolling box that fills the pane.
export const PreviewWidth: Story = {
  args: { isWide: true, initialMode: "preview", width: "sm" },
  play: async ({ canvas }) => {
    const scroller = canvas.getByRole("group", { name: "Preview" });
    // The tests' DOM has no stylesheet, so look for the width's class.
    const maxWidth = stylex.props(transcriptWidthStyles.sm).className ?? "";
    await expect(scroller).not.toHaveClass(maxWidth);
    const column = scroller.firstElementChild;
    if (!column) throw new Error("The preview has no column");
    await expect(column).toHaveClass(maxWidth);
    await expect(column).toContainElement(
      canvas.getByRole("heading", { name: "Guide" }),
    );
  },
};

function HtmlDemo() {
  const [last, setLast] = useState("none");
  const editorRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  return (
    <VStack gap={2}>
      <VStack xstyle={styles.panel}>
        <FileEditorFrame
          name="index.html"
          content="<h1>Hi</h1>"
          preview={null}
          mode="source"
          onModeChange={() => {}}
          onOpenPreview={() => setLast("previewed")}
          linkBase="/r"
          isDeleted={false}
          hasChanged={false}
          onSave={() => setLast("saved")}
          onOverwrite={() => {}}
          onDiscard={() => {}}
          editorRef={editorRef}
          previewRef={previewRef}
        >
          <Text type="code">{"<h1>Hi</h1>"}</Text>
        </FileEditorFrame>
      </VStack>
      <Text type="supporting">Last: {last}</Text>
    </VStack>
  );
}

// An HTML file's Preview button opens its preview tab.
export const Html: Story = {
  render: () => <HtmlDemo />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await expect(canvas.getByRole("button", { name: "Preview" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Last: previewed")).toBeInTheDocument();
  },
};

function MediaDemo({ kind }: { kind: "error" | "binary" }) {
  const [last, setLast] = useState("none");
  const open = () => setLast("opened outside");
  return (
    <VStack gap={2}>
      <VStack xstyle={styles.panel}>
        {kind === "binary" ? (
          <BinaryFileView onOpenExternally={open} />
        ) : (
          <MediaFileView
            name="logo.png"
            media={{ status: "error", error: "No such file" }}
            onRetry={() => setLast("retried")}
            onOpenExternally={open}
          />
        )}
      </VStack>
      <Text type="supporting">Last: {last}</Text>
    </VStack>
  );
}

export const UnreadableImage: Story = {
  render: () => <MediaDemo kind="error" />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Last: retried")).toBeInTheDocument();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Last: opened outside")).toBeInTheDocument();
  },
};

export const BinaryFile: Story = {
  render: () => <MediaDemo kind="binary" />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Last: opened outside")).toBeInTheDocument();
  },
};
