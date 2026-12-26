import type { ReviewComment } from "@ai-leash/core/types";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { expect, waitFor } from "storybook/test";
import { CommentThread } from "./CommentThread";
import { ReviewDrawer } from "./ReviewDrawer";

const styles = stylex.create({ panel: { width: "26rem" } });

const COMMENTS: ReviewComment[] = [
  {
    id: "c1",
    path: "src/login.ts",
    startLine: 12,
    endLine: 18,
    snippet: "",
    body: "Handle the expired token here.",
    createdAtMs: 0,
    anchor: { startLine: 12, endLine: 18 },
  },
];

function Demo({
  view,
  failure,
}: {
  view: "thread" | "new" | "drawer";
  // Why saving fails.
  failure?: string;
}) {
  const [last, setLast] = useState("none");
  return (
    <VStack gap={2} xstyle={styles.panel}>
      {view === "drawer" ? (
        <ReviewDrawer
          comments={COMMENTS}
          onOpen={(c) => setLast(`open ${c.id}`)}
          onDelete={(c) => setLast(`delete ${c.id}`)}
        />
      ) : (
        <CommentThread
          saveKeys="⌃↵"
          startLine={12}
          endLine={18}
          body={view === "new" ? undefined : "Handle the expired token here."}
          onSave={async (body) => {
            if (failure) throw failure;
            setLast(`save ${body}`);
          }}
          onCancel={() => setLast("cancel")}
          onDelete={() => setLast("delete")}
        />
      )}
      <Text type="supporting">Last: {last}</Text>
    </VStack>
  );
}

const meta = {
  title: "Panels/Review",
  component: Demo,
  args: { view: "thread" },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

// A saved comment: Tab to Edit, type, Ctrl+Enter saves.
export const EditAComment: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await expect(
      canvas.getByRole("button", { name: "Edit comment" }),
    ).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    const box = await canvas.findByRole("textbox");
    await waitFor(() => expect(box).toHaveFocus());
    await userEvent.clear(box);
    await userEvent.keyboard("Done{Control>}{Enter}{/Control}");
    await expect(canvas.getByText("Last: save Done")).toBeInTheDocument();
  },
};

export const NewComment: Story = {
  args: { view: "new" },
  play: async ({ canvas, userEvent }) => {
    const box = await canvas.findByRole("textbox");
    await waitFor(() => expect(box).toHaveFocus());
    await userEvent.keyboard("Why?{Control>}{Enter}{/Control}");
    await expect(canvas.getByText("Last: save Why?")).toBeInTheDocument();
  },
};

// What was written isn't lost.
export const NotSaved: Story = {
  args: { view: "new", failure: "The disk is full." },
  play: async ({ canvas, userEvent }) => {
    const box = await canvas.findByRole("textbox");
    await userEvent.type(box, "Why?{Control>}{Enter}{/Control}");
    await expect(
      await canvas.findByText("The disk is full."),
    ).toBeInTheDocument();
    await expect(box).toHaveValue("Why?");
  },
};

export const Drawer: Story = {
  args: { view: "drawer" },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByText("src/login.ts:12–18"));
    await expect(canvas.getByText("Last: open c1")).toBeInTheDocument();
  },
};
