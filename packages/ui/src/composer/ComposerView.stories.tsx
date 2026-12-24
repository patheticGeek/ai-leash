import type { Attachment } from "@ai-leash/core/types";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ComponentProps, useState } from "react";
import { expect, fn, waitFor } from "storybook/test";
import { attachment } from "../thread/storyFixtures";
import ComposerView from "./ComposerView";
import { commands, mentions, queued, todo, toolbar } from "./composerFixtures";

type ViewProps = ComponentProps<typeof ComposerView>;

// What an app does around the view: holds the text, what's attached and what's
// queued, and opens the `@` menu.
function Composer(props: ViewProps) {
  const [value, setValue] = useState(props.value);
  const [items, setItems] = useState<Attachment[]>(
    props.attachments?.items ?? [],
  );
  const [messages, setMessages] = useState(props.queue?.messages ?? []);
  const [active, setActive] = useState(0);
  const [isDismissed, setIsDismissed] = useState(false);
  return (
    <ComposerView
      {...props}
      value={value}
      onChange={(next) => {
        setValue(next);
        setIsDismissed(false);
        props.onChange(next);
      }}
      attachments={
        props.attachments && {
          ...props.attachments,
          items,
          onRemove: (id) => {
            setItems((all) => all.filter((a) => a.id !== id));
            props.attachments?.onRemove(id);
          },
        }
      }
      queue={
        props.queue && {
          ...props.queue,
          messages,
          onCancel: (id) => {
            setMessages((all) => all.filter((m) => m.id !== id));
            props.queue?.onCancel(id);
          },
        }
      }
      mentions={
        value.endsWith("@") && !isDismissed
          ? {
              matches: mentions,
              activeIndex: active,
              onActiveIndexChange: setActive,
              onSelect: (option) => {
                setValue(
                  option.kind === "file" ? `@${option.path} ` : "@thread:t1 ",
                );
              },
              onDismiss: () => setIsDismissed(true),
            }
          : null
      }
    />
  );
}

const attachments = {
  items: [] as Attachment[],
  onAttach: fn(),
  onRemove: fn(),
  onOpenFile: fn(),
};
const queue = {
  messages: [],
  onQueue: fn(),
  onCancel: fn(),
  onSendNow: fn(),
};

const meta = {
  title: "Composer/ComposerView",
  component: ComposerView,
  render: (args) => <Composer {...args} />,
  args: {
    value: "",
    onChange: fn(),
    onSend: fn(),
    onStop: fn(),
    isRunning: false,
    commands,
    toolbar,
    attachments,
    queue,
    usage: { usedTokens: 62_000, contextLength: 100_000 },
    keyHints: { send: "↵", queue: "⌃↵", focus: "/" },
  },
} satisfies Meta<typeof ComposerView>;

export default meta;
type Story = StoryObj<typeof meta>;

// Tab: the text, the controls (one stop, ← → inside, Home and End), then Send.
export const Toolbar: Story = {
  args: { value: "Fix the redirect" },
  play: async ({ args, canvas, userEvent }) => {
    const button = (name: RegExp | string) =>
      canvas.getByRole("button", { name });
    const text = canvas.getByRole("textbox", { name: "Message" });
    await userEvent.tab();
    await expect(text).toHaveFocus();
    await userEvent.tab();
    await expect(button("Attach files")).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await expect(button("Sonnet")).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    await expect(button("Ask first")).toHaveFocus();
    await userEvent.keyboard("{End}");
    await expect(button(/of context used/)).toHaveFocus();
    // Out to Send, and back in at the control left last.
    await userEvent.tab();
    await expect(button(/send/i)).toHaveFocus();
    await userEvent.tab({ shift: true });
    await expect(button(/of context used/)).toHaveFocus();
    await userEvent.keyboard("{Home}{Enter}");
    await expect(args.attachments?.onAttach).toHaveBeenCalled();
    await userEvent.tab({ shift: true });
    await expect(text).toHaveFocus();
  },
};

// Enter sends and Shift+Enter is a new line; the text stays the app's.
export const Typing: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const text = canvas.getByRole("textbox", { name: "Message" });
    await expect(canvas.getByRole("button", { name: /send/i })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await userEvent.type(text, "One{Shift>}{Enter}{/Shift}two");
    await expect(text).toHaveValue("One\ntwo");
    await expect(args.onSend).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    await expect(args.onSend).toHaveBeenCalledTimes(1);
    await expect(text).toHaveValue("One\ntwo");
  },
};

// macOS autocorrect changes the text, then selects the word, and only then
// sends `input`: the `select` in between must not put the old text back.
export const Autocorrect: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const text = canvas.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Message",
    });
    await userEvent.type(text, "fix teh");
    // As the browser writes it: past React's own `value` setter.
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )?.set?.call(text, "fix the ");
    text.setSelectionRange(4, 7);
    text.dispatchEvent(new Event("select", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve));
    await expect(text).toHaveValue("fix the ");
    text.dispatchEvent(new Event("input", { bubbles: true }));
    await expect(args.onChange).toHaveBeenLastCalledWith("fix the ");
    await expect(text).toHaveValue("fix the ");
  },
};

// Compose mode: Enter is a new line, Ctrl+Enter sends.
export const ComposeMode: Story = {
  args: { isComposeMode: true },
  play: async ({ args, canvas, userEvent }) => {
    const text = canvas.getByRole("textbox", { name: "Message" });
    await userEvent.type(text, "One{Enter}");
    await expect(args.onSend).not.toHaveBeenCalled();
    await expect(text).toHaveValue("One\n");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await expect(args.onSend).toHaveBeenCalledTimes(1);
  },
};

// Driven from outside only, as the demo's player does.
export const Scripted: Story = {
  render: (args) => <ComposerView {...args} />,
  args: { value: "Typed by a script", isRunning: true },
  play: async ({ args, canvas, userEvent }) => {
    const text = canvas.getByRole("textbox", { name: "Message" });
    await expect(text).toHaveValue("Typed by a script");
    await userEvent.type(text, "!");
    await expect(args.onChange).toHaveBeenLastCalledWith("Typed by a script!");
    await expect(text).toHaveValue("Typed by a script");
    await userEvent.click(canvas.getByRole("button", { name: /stop/i }));
    await expect(args.onStop).toHaveBeenCalled();
  },
};

// The slash menu: focus stays in the text, ↓ moves, Enter picks (and doesn't
// send), Esc closes it until the text changes.
export const SlashMenu: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const text = canvas.getByRole("textbox", { name: "Message" });
    await userEvent.type(text, "/c");
    await waitFor(() =>
      expect(canvas.getByText("Summarize the thread")).toBeInTheDocument(),
    );
    await expect(text).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect(canvas.queryByText("Summarize the thread")).toBeNull();
    await userEvent.type(text, "{Backspace}");
    await waitFor(() =>
      expect(canvas.getByText("Summarize the thread")).toBeInTheDocument(),
    );
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(text).toHaveValue("/compact ");
    await expect(text).toHaveFocus();
    await expect(args.onSend).not.toHaveBeenCalled();
  },
};

// The `@` menu, the same way; its matches are the app's.
export const MentionMenu: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const text = canvas.getByRole("textbox", { name: "Message" });
    await userEvent.type(text, "@");
    await waitFor(() =>
      expect(canvas.getByText("login.ts")).toBeInTheDocument(),
    );
    await expect(canvas.getByText("auth/")).toBeInTheDocument();
    // Its threads are this project's; a side thread is marked as one.
    await expect(canvas.getByText("Side thread")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expect(canvas.queryByText("login.ts")).toBeNull();
    await userEvent.type(text, " @");
    await userEvent.keyboard("{ArrowDown}{Tab}");
    await expect(text).toHaveValue("@src/auth ");
    await expect(text).toHaveFocus();
    await expect(args.onSend).not.toHaveBeenCalled();
  },
};

// The `:` menu, the same way: the emoji goes in where the shortcode was, and
// colons that aren't a shortcode's leave Enter to send.
export const EmojiMenu: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const text = canvas.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Message",
    });
    await userEvent.type(text, "Nice work");
    await userEvent.type(text, " :tad", {
      initialSelectionStart: 4,
      initialSelectionEnd: 4,
    });
    await waitFor(() =>
      expect(canvas.getByText("party popper")).toBeInTheDocument(),
    );
    await expect(text).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect(canvas.queryByText("party popper")).toBeNull();
    await userEvent.keyboard("{Backspace>5/} :tada:");
    await waitFor(() =>
      expect(canvas.getByText("party popper")).toBeInTheDocument(),
    );
    await userEvent.keyboard("{Enter}");
    await expect(text).toHaveValue("Nice 🎉 work");
    await waitFor(() => expect(text.selectionStart).toBe("Nice 🎉".length));
    await expect(args.onSend).not.toHaveBeenCalled();
    await userEvent.type(text, " at 16:30{Enter}");
    await expect(args.onSend).toHaveBeenCalledTimes(1);
  },
};

// While a turn runs: Stop, and Queue or Ctrl+Enter for what's typed. The
// drawers' rows are one tab stop each; Delete removes, and after the last one
// focus is in the text.
export const Running: Story = {
  args: {
    value: "And the docs",
    isRunning: true,
    todo,
    attachments: {
      ...attachments,
      items: [
        attachment({ id: "notes" }),
        attachment({ id: "log", name: "build.log" }),
      ],
    },
    queue: { ...queue, messages: queued },
  },
  play: async ({ args, canvas, userEvent }) => {
    const text = canvas.getByRole("textbox", { name: "Message" });
    const option = (name: string) => canvas.getByRole("option", { name });
    await userEvent.click(text);
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await userEvent.click(canvas.getByRole("button", { name: "Queue" }));
    await expect(args.queue?.onQueue).toHaveBeenCalledTimes(2);

    // Back from the text: the queued messages, as one stop.
    await userEvent.click(text);
    await userEvent.tab({ shift: true });
    await expect(option("Then run the tests")).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await expect(option("And open a PR")).toHaveFocus();
    await userEvent.keyboard("{Delete}");
    await expect(args.queue?.onCancel).toHaveBeenLastCalledWith(2);
    await waitFor(() => expect(option("Then run the tests")).toHaveFocus());
    await userEvent.keyboard("{Delete}");
    await waitFor(() => expect(text).toHaveFocus());

    // Then the attachments.
    await userEvent.tab({ shift: true });
    await expect(option("notes.md")).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}{Delete}");
    await expect(args.attachments?.onRemove).toHaveBeenLastCalledWith("log");
    await waitFor(() => expect(option("notes.md")).toHaveFocus());
  },
};

// Everything that can sit around the box.
export const Decorated: Story = {
  args: {
    isFloating: false,
    attachments: {
      ...attachments,
      pending: [{ key: "p", name: "shot.png" }],
      isDragOver: true,
    },
    threadDrop: "mention",
    review: { count: 2, drawer: null, onSend: fn() },
    banners: <Text>A banner</Text>,
    checkout: <Text>The checkout bar</Text>,
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("Drop to attach")).toBeInTheDocument();
    await expect(
      canvas.getByText("Drop to mention this thread"),
    ).toBeInTheDocument();
    await expect(canvas.getByText("A banner")).toBeInTheDocument();
    await expect(canvas.getByText("The checkout bar")).toBeInTheDocument();
    await userEvent.click(
      canvas.getByRole("button", { name: "Send review (2)" }),
    );
    await expect(args.review?.onSend).toHaveBeenCalled();
  },
};

// A prompt takes the box's place.
export const Prompt: Story = {
  args: { prompt: <Text>May I run this?</Text> },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("May I run this?")).toBeInTheDocument();
    await expect(canvas.queryByRole("textbox")).toBeNull();
  },
};

// Pinned over a transcript, in a narrow column.
export const CompactFloating: Story = {
  args: { isCompact: true, isFloating: true },
  decorators: [
    (Story) => (
      <VStack width={360} height={400}>
        <Story />
      </VStack>
    ),
  ],
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("textbox", { name: "Message" }),
    ).toBeInTheDocument();
  },
};
