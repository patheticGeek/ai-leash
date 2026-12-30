import type {
  BoardTask,
  FinishConfirmation,
  TaskPatch,
} from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, screen, waitFor, within } from "storybook/test";
import BoardSettingsDialog from "./BoardSettingsDialog";
import { BOARD, EPICS, setupOf, threadsOfTask } from "./boardFixture";
import FinishTaskDialog from "./FinishTaskDialog";
import NewTaskDialog from "./NewTaskDialog";
import StartTaskDialog from "./StartTaskDialog";
import TaskDetailsDialog from "./TaskDetailsDialog";
import { StoryStartFields, StoryTaskFields } from "./taskStoryFields";

const CHANGES: Pick<FinishConfirmation, "uncommitted" | "unmergedCommits"> = {
  uncommitted: ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts"],
  unmergedCommits: ["3f2a1c0 Move the views"],
};
// The task once `patch` is saved: null cleared what it's for.
const patched = (
  task: BoardTask,
  {
    size,
    epicId,
    description,
    label,
    issueUrl,
    pullRequestUrl,
    beforeTaskId: _,
    ...rest
  }: TaskPatch,
): BoardTask => ({
  ...task,
  ...rest,
  description:
    description === undefined ? task.description : (description ?? undefined),
  size: size === undefined ? task.size : (size ?? undefined),
  epicId: epicId === undefined ? task.epicId : (epicId ?? undefined),
  label: label === undefined ? task.label : (label ?? undefined),
  issueUrl: issueUrl === undefined ? task.issueUrl : (issueUrl ?? undefined),
  pullRequestUrl:
    pullRequestUrl === undefined
      ? task.pullRequestUrl
      : (pullRequestUrl ?? undefined),
});

type Kind =
  | "new"
  | "details"
  | "start"
  | "finish"
  | "cleanup"
  | "failed"
  | "settings";

// Each dialog behind the button that opens it, over a task it keeps itself.
function Demo({
  kind,
  number = 4,
  isRefused = false,
  sharedCheckout = false,
}: {
  kind: Kind;
  // The task it's about.
  number?: number;
  // The backend says no.
  isRefused?: boolean;
  sharedCheckout?: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [last, setLast] = useState("none");
  const [task, setTask] = useState(
    () => BOARD.tasks.find((t) => t.number === number) as BoardTask,
  );
  const close = () => setIsOpen(false);
  const act = async (what: string) => {
    if (isRefused) throw new Error("the disk is full");
    setLast(what);
  };
  return (
    <VStack gap={2}>
      <Button label="Open" onClick={() => setIsOpen(true)} />
      <Text type="supporting">Last: {last}</Text>
      {kind === "new" && (
        <NewTaskDialog
          open={isOpen}
          onOpenChange={setIsOpen}
          projectName="website"
          epics={EPICS}
          status="todo"
          epicId="e1"
          sharedCheckout={sharedCheckout}
          onCreate={async (fields, startNow) => {
            await act(
              `create ${fields.title} in ${fields.epicId}${startNow ? ", started" : ""}`,
            );
            close();
          }}
          renderAgentFields={(pick, onChange) => (
            <StoryTaskFields value={pick} onChange={onChange} />
          )}
        />
      )}
      {kind === "details" && (
        <TaskDetailsDialog
          task={isOpen ? task : null}
          onClose={close}
          projectRoot="/home/me/website"
          epics={EPICS}
          sharedCheckout={sharedCheckout}
          threads={threadsOfTask(task)}
          setup={threadsOfTask(task).length === 1 ? setupOf(task) : null}
          onSave={async (patch) => {
            await act(`save ${JSON.stringify(patch)}`);
            setTask((t) => patched(t, patch));
          }}
          onFinish={(isDropped) => act(isDropped ? "drop" : "finish")}
          onStart={() => act("start")}
          onDelete={async () => {
            await act("delete");
            close();
          }}
          onStop={(id) => setLast(`stop ${id}`)}
          onOpenThread={(id) => {
            setLast(`open ${id}`);
            close();
          }}
          renderAgentFields={(pick, onChange) => (
            <StoryTaskFields value={pick} onChange={onChange} />
          )}
        />
      )}
      {kind === "start" && (
        <StartTaskDialog
          task={isOpen ? task : null}
          onClose={close}
          onStart={async (pick, openAfter) => {
            await act(
              `start on ${pick.agent ?? "the default"}${openAfter ? ", then open" : ""}`,
            );
            close();
          }}
          renderAgentFields={(pick, onChange) => (
            <StoryStartFields value={pick} onChange={onChange} />
          )}
        />
      )}
      {(kind === "finish" || kind === "cleanup" || kind === "failed") && (
        <FinishTaskDialog
          pending={
            isOpen && kind !== "failed"
              ? {
                  taskNumber: task.number,
                  ...CHANGES,
                  threadsToCleanUp: kind === "cleanup" ? ["t"] : [],
                }
              : null
          }
          error={isOpen && kind === "failed" ? "the disk is full" : null}
          isWorking={false}
          onConfirm={() => {
            setLast("remove the worktree");
            close();
          }}
          onCleanUp={() => {
            setLast("have the agent clean up");
            close();
          }}
          onClose={close}
        />
      )}
      {kind === "settings" && (
        <BoardSettingsDialog
          open={isOpen}
          onOpenChange={setIsOpen}
          isParallel={false}
          sharedCheckout
          onSave={async (isParallel) => {
            await act(isParallel ? "parallel" : "one at a time");
            close();
          }}
        />
      )}
    </VStack>
  );
}

const meta = {
  title: "Board/Task dialogs",
  component: Demo,
  args: { kind: "new" },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;
type Play = Parameters<NonNullable<Story["play"]>>[0];

const open = async (userEvent: Play["userEvent"], role = "dialog") => {
  screen.getByRole("button", { name: "Open" }).focus();
  await userEvent.keyboard("{Enter}");
  return screen.findByRole(role);
};

// Every one of them gives focus back to what opened it.
const expectClosed = (canvas: Play["canvas"]) =>
  waitFor(() =>
    expect(canvas.getByRole("button", { name: "Open" })).toHaveFocus(),
  );

// Opens in the title; Enter there creates it.
export const NewTask: Story = {
  play: async ({ canvas, userEvent }) => {
    await open(userEvent);
    const title = screen.getByPlaceholderText("Task title");
    await waitFor(() => expect(title).toHaveFocus());
    await expect(
      screen.getByRole("button", { name: "Create task" }),
    ).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("Ship it");
    await userEvent.click(screen.getByLabelText("Start it right away"));
    title.focus();
    await userEvent.keyboard("{Enter}");
    await expect(
      await canvas.findByText("Last: create Ship it in e1, started"),
    ).toBeInTheDocument();
    await expectClosed(canvas);
  },
};

// Esc asks before dropping a draft, and a refused create keeps it.
export const NewTaskRefused: Story = {
  args: { isRefused: true, sharedCheckout: true },
  play: async ({ canvas, userEvent }) => {
    await open(userEvent);
    const title = screen.getByPlaceholderText("Task title");
    await waitFor(() => expect(title).toHaveFocus());
    await userEvent.keyboard("Ship it{Enter}");
    await expect(
      await screen.findByText(/the disk is full/),
    ).toBeInTheDocument();
    await expect(title).toHaveValue("Ship it");
    await expect(
      screen.getByText("None — shares the project's"),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(
      await screen.findByRole("button", { name: "Discard" }),
    );
    await expectClosed(canvas);
  },
};

// Not started: the title is edited in place (Esc cancels only the edit), and
// its pickers are there to change.
export const NotStarted: Story = {
  args: { kind: "details" },
  play: async ({ canvas, userEvent }) => {
    await open(userEvent);
    await userEvent.click(screen.getByRole("button", { name: "Edit title" }));
    const field = screen.getByLabelText("Title");
    await userEvent.clear(field);
    await userEvent.type(field, "Nope{Escape}");
    await expect(
      screen.getByRole("heading", { name: "Extract the composer" }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Edit title" }));
    await userEvent.clear(screen.getByLabelText("Title"));
    await userEvent.type(screen.getByLabelText("Title"), "Split it{Enter}");
    await expect(
      canvas.getByText('Last: save {"title":"Split it"}'),
    ).toBeInTheDocument();
    await expect(
      screen.getAllByRole("button", { name: "Settings default" }),
    ).toHaveLength(3);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await expect(canvas.getByText("Last: start")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expectClosed(canvas);
  },
};

// The ID and links save as they're left. A link that isn't one stays, saying so.
export const IdAndLinks: Story = {
  args: { kind: "details" },
  play: async ({ canvas, userEvent }) => {
    const dialog = within(await open(userEvent));
    await userEvent.type(dialog.getByLabelText("ID"), "ENG-482{Enter}");
    await expect(
      canvas.getByText('Last: save {"label":"ENG-482"}'),
    ).toBeInTheDocument();
    await expect(
      await dialog.findByRole("heading", { name: "ENG-482" }),
    ).toBeInTheDocument();
    const issue = dialog.getByLabelText("Issue");
    await userEvent.type(issue, "ENG-482{Enter}");
    await expect(dialog.getByText(/Paste a full link/)).toBeInTheDocument();
    await expect(issue).toHaveValue("ENG-482");
    await userEvent.keyboard("{Escape}");
    await expect(issue).toHaveValue("");
    await userEvent.type(issue, "https://a.dev/1{Enter}");
    await expect(
      canvas.getByText('Last: save {"issueUrl":"https://a.dev/1"}'),
    ).toBeInTheDocument();
    await userEvent.clear(dialog.getByLabelText("ID"));
    await userEvent.tab();
    await expect(
      canvas.getByText('Last: save {"label":null}'),
    ).toBeInTheDocument();
  },
};

// Started: what it runs with is read-only, its thread's state is live.
export const Started: Story = {
  args: { kind: "details", number: 5 },
  play: async ({ canvas, userEvent }) => {
    const dialog = within(await open(userEvent));
    await expect(dialog.getByText(/Working for/)).toBeInTheDocument();
    await expect(dialog.getByText("Claude Code")).toBeInTheDocument();
    await expect(dialog.getByText("task-5")).toBeInTheDocument();
    await expect(dialog.getByText("task/5-board")).toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Stop" }));
    await expect(canvas.getByText("Last: stop thread-5")).toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Open thread" }));
    await expect(canvas.getByText("Last: open thread-5")).toBeInTheDocument();
  },
};

// Deleting asks first; Esc there goes back to the window.
export const DeleteTask: Story = {
  args: { kind: "details" },
  play: async ({ canvas, userEvent }) => {
    const dialog = within(await open(userEvent));
    const remove = dialog.getByRole("button", { name: "Delete task" });
    await userEvent.click(remove);
    await screen.findByRole("alertdialog");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(remove).toHaveFocus());
    await userEvent.click(remove);
    const confirm = within(await screen.findByRole("alertdialog"));
    await userEvent.click(confirm.getByRole("button", { name: "Delete task" }));
    await expect(canvas.getByText("Last: delete")).toBeInTheDocument();
    await expectClosed(canvas);
  },
};

// All of its threads, each with how it is; none is more its own than another.
export const SeveralThreads: Story = {
  args: { kind: "details", number: 6 },
  play: async ({ canvas, userEvent }) => {
    const dialog = within(await open(userEvent));
    await expect(
      dialog.getByText("Look into roving focus"),
    ).toBeInTheDocument();
    const buttons = dialog.getAllByRole("button", { name: "Open thread" });
    await expect(buttons).toHaveLength(3);
    await userEvent.click(buttons[1]);
    await expect(canvas.getByText("Last: open thread-7")).toBeInTheDocument();
  },
};

export const SaveRefused: Story = {
  args: { kind: "details", isRefused: true },
  play: async ({ userEvent }) => {
    const dialog = within(await open(userEvent));
    await userEvent.click(dialog.getByRole("button", { name: "Start" }));
    await expect(
      await screen.findByText(/the disk is full/),
    ).toBeInTheDocument();
  },
};

export const StartTask: Story = {
  args: { kind: "start" },
  play: async ({ canvas, userEvent }) => {
    const dialog = within(await open(userEvent));
    await expect(
      dialog.getByText(/native agent uses high effort/),
    ).toBeInTheDocument();
    dialog.getByRole("combobox", { name: /Agent/ }).focus();
    await userEvent.keyboard("git");
    // One that lists no models takes a typed one.
    await expect(dialog.getByPlaceholderText("Model id")).toBeInTheDocument();
    await userEvent.click(
      dialog.getByLabelText("Open its thread after starting"),
    );
    await userEvent.click(dialog.getByRole("button", { name: "Start" }));
    await expect(
      canvas.getByText("Last: start on copilot, then open"),
    ).toBeInTheDocument();
    await expectClosed(canvas);
  },
};

// What removing the worktree would lose, and Esc keeps it.
export const FinishTask: Story = {
  args: { kind: "finish" },
  play: async ({ canvas, userEvent }) => {
    await open(userEvent, "alertdialog");
    await expect(
      screen.getByText("Finish Task 4 with uncommitted changes?"),
    ).toBeInTheDocument();
    await expect(
      screen.getByText(
        /4 uncommitted files \(src\/a\.ts, src\/b\.ts, src\/c\.ts, …\) and 1 commit not merged/,
      ),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expectClosed(canvas);
    await expect(canvas.getByText("Last: none")).toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    await userEvent.click(
      await screen.findByRole("button", { name: "Remove worktree" }),
    );
    await expect(
      canvas.getByText("Last: remove the worktree"),
    ).toBeInTheDocument();
  },
};

// Something is left to clean up: the agent can do that first, and nothing is
// done until the user says so.
export const FinishLeavesSomething: Story = {
  args: { kind: "cleanup" },
  play: async ({ canvas, userEvent }) => {
    const dialog = await open(userEvent, "dialog");
    await expect(
      within(dialog).getByText("Clean up before it's done?"),
    ).toBeInTheDocument();
    await expect(
      within(dialog).getByText(/4 uncommitted files/),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await expectClosed(canvas);
    await expect(canvas.getByText("Last: none")).toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    await userEvent.click(
      await screen.findByRole("button", { name: "Have the agent clean up" }),
    );
    await expect(
      canvas.getByText("Last: have the agent clean up"),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    await userEvent.click(
      await screen.findByRole("button", { name: "Mark as done anyway" }),
    );
    await expect(
      canvas.getByText("Last: remove the worktree"),
    ).toBeInTheDocument();
  },
};

export const FinishFailed: Story = {
  args: { kind: "failed" },
  play: async ({ canvas, userEvent }) => {
    await open(userEvent, "alertdialog");
    await expect(screen.getByText("the disk is full")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "OK" }));
    await expectClosed(canvas);
  },
};

export const BoardSettings: Story = {
  args: { kind: "settings" },
  play: async ({ canvas, userEvent }) => {
    await open(userEvent);
    screen.getByLabelText(/Allow several tasks/).focus();
    await userEvent.keyboard(" ");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByText("Last: parallel")).toBeInTheDocument();
    await expectClosed(canvas);
  },
};
