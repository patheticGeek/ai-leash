import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, screen, waitFor } from "storybook/test";
import {
  DeleteThreadDialog,
  RemoveProjectDialog,
  RenameTerminalDialog,
} from "./dialogs";

function Demo({
  kind,
  needsCleanup,
}: {
  kind: "thread" | "project" | "terminal";
  needsCleanup?: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [last, setLast] = useState("none");
  const close = () => setIsOpen(false);
  const confirm = () => {
    setLast("confirmed");
    close();
  };
  return (
    <VStack gap={2}>
      <Button label="Open" onClick={() => setIsOpen(true)} />
      <Text type="supporting">Last: {last}</Text>
      {kind === "thread" && (
        <DeleteThreadDialog
          thread={isOpen ? { title: "Fix the login redirect" } : null}
          isRunning
          isDeleting={false}
          needsCleanup={needsCleanup}
          onCleanUp={() => {
            setLast("cleaning up");
            close();
          }}
          onCancel={close}
          onConfirm={confirm}
        />
      )}
      {kind === "project" && (
        <RemoveProjectDialog
          project={isOpen ? { name: "website", threadCount: 3 } : null}
          isRemoving={false}
          onCancel={close}
          onConfirm={confirm}
        />
      )}
      {kind === "terminal" && (
        <RenameTerminalDialog
          terminal={
            isOpen ? { id: "t1", name: null, automaticTitle: "zsh" } : null
          }
          onRename={(id, name) => setLast(`${id} is ${name ?? "automatic"}`)}
          onClose={close}
        />
      )}
    </VStack>
  );
}

const meta = {
  title: "Panels/Dialogs",
  component: Demo,
  args: { kind: "thread" },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

// Opens on Delete, so Enter confirms.
export const DeleteThread: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    const confirm = await screen.findByRole("button", { name: "Delete" });
    await expect(screen.getByText(/still running/)).toBeInTheDocument();
    await waitFor(() => expect(confirm).toHaveFocus());
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Last: confirmed")).toBeInTheDocument();
  },
};

// Something is left to clean up: Enter has the agent do that, not delete.
export const DeleteThreadLeavesSomething: Story = {
  args: {
    needsCleanup: true,
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    const cleanUp = await screen.findByRole("button", {
      name: "Have the agent clean up",
    });
    await expect(screen.getByText(/left something to clean up/)).toBeVisible();
    await waitFor(() => expect(cleanUp).toHaveFocus());
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Last: cleaning up")).toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Open" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Delete anyway" }),
    );
    await expect(canvas.getByText("Last: confirmed")).toBeInTheDocument();
  },
};

export const RemoveProject: Story = {
  args: { kind: "project" },
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(await screen.findByText(/its 3 threads/)).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Remove project" }),
    );
    await expect(canvas.getByText("Last: confirmed")).toBeInTheDocument();
  },
};

// Opens in the field; Enter saves.
export const RenameTerminal: Story = {
  args: { kind: "terminal" },
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    const field = await screen.findByPlaceholderText("zsh");
    await waitFor(() => expect(field).toHaveFocus());
    await userEvent.keyboard("server{Enter}");
    await expect(canvas.getByText("Last: t1 is server")).toBeInTheDocument();
  },
};
