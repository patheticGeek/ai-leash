import { insertMentionAt, mentionResolver } from "@ai-leash/core/text";
import type { Attachment } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ComponentProps, useRef, useState } from "react";
import { expect, fireEvent, fn, waitFor, within } from "storybook/test";
import {
  messageSelection,
  messageText,
  selectInMessage,
  writeMessage,
} from "../testing";
import { attachment } from "../thread/storyFixtures";
import ComposerView, { type ComposerDrop } from "./ComposerView";
import { commands, mentions, queued, todo, toolbar } from "./composerFixtures";
import { mentionOptionText } from "./mentionOption";
import type { MessageFieldHandle } from "./messageField/editor";

type ViewProps = ComponentProps<typeof ComposerView>;

// What an app does around the view: holds the text, what's attached and what's
// queued, and opens the `@` menu.
function Composer(props: ViewProps) {
  const [value, setValue] = useState(props.value);
  const [items, setItems] = useState<readonly Attachment[]>(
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
                setValue(`${mentionOptionText(option)} `);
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

// Empty, the caret is one line tall beside a placeholder of two lines or more:
// that's floated, so it's not in the caret's line (nothing measures a caret).
export const Empty: Story = {
  args: { value: "" },
  play: async ({ canvas }) => {
    const text = canvas.getByRole("textbox", { name: "Message" });
    const placeholder = text.querySelector(".cm-placeholder");
    await expect(placeholder).toHaveTextContent(
      "@ for files/threads/browser/terminal",
    );
    const style = getComputedStyle(placeholder as Element);
    await expect(style.float).toBe("left");
    await expect(style.marginInlineEnd).toBe("-100%");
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
    await expect(messageText(text)).toBe("One\ntwo");
    await expect(args.onSend).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    await expect(args.onSend).toHaveBeenCalledTimes(1);
    await expect(messageText(text)).toBe("One\ntwo");
  },
};

// Compose mode: Enter is a new line, Ctrl+Enter sends.
export const ComposeMode: Story = {
  args: { isComposeMode: true },
  play: async ({ args, canvas, userEvent }) => {
    const text = canvas.getByRole("textbox", { name: "Message" });
    await userEvent.type(text, "One{Enter}");
    await expect(args.onSend).not.toHaveBeenCalled();
    await expect(messageText(text)).toBe("One\n");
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
    await expect(messageText(text)).toBe("Typed by a script");
    await userEvent.click(text);
    selectInMessage(text, messageText(text).length);
    await userEvent.keyboard("!");
    await expect(args.onChange).toHaveBeenLastCalledWith("Typed by a script!");
    await expect(messageText(text)).toBe("Typed by a script");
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
    await userEvent.keyboard("{Backspace}");
    await waitFor(() =>
      expect(canvas.getByText("Summarize the thread")).toBeInTheDocument(),
    );
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(messageText(text)).toBe("/compact ");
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
    await expect(messageText(text)).toBe("@src/auth/ ");
    await expect(text).toHaveFocus();
    // Terminals and Browser tabs follow the threads, under their headings.
    await userEvent.keyboard("@");
    await waitFor(() =>
      expect(canvas.getByText("Terminals")).toBeInTheDocument(),
    );
    await expect(canvas.getByText("Browser tabs")).toBeInTheDocument();
    await userEvent.click(canvas.getByText("pnpm dev"));
    await waitFor(() => expect(messageText(text)).toBe("@terminal:5f3a9c12 "));
    await expect(args.onSend).not.toHaveBeenCalled();
  },
};

// The `:` menu, the same way: the emoji goes in where the shortcode was, and
// colons that aren't a shortcode's leave Enter to send.
export const EmojiMenu: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const text = canvas.getByRole("textbox", {
      name: "Message",
    });
    await userEvent.type(text, "Nice work");
    selectInMessage(text, 4);
    await userEvent.keyboard(" :tad");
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
    await expect(messageText(text)).toBe("Nice 🎉 work");
    await waitFor(() =>
      expect(messageSelection(text)[0]).toBe("Nice 🎉".length),
    );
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
    drop: { token: "@thread:8d21e0aa" },
    review: { count: 2, drawer: null, onSend: fn() },
    banners: <Text>A banner</Text>,
    checkout: <Text>The checkout bar</Text>,
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("Drop to attach")).toBeInTheDocument();
    // What a drop would add, in the box.
    const box = canvas.getByRole("textbox", { name: "Message" });
    await expect(box.querySelector(".al-drop-ghost")).not.toBeNull();
    await expect(canvas.getByText("A banner")).toBeInTheDocument();
    await expect(canvas.getByText("The checkout bar")).toBeInTheDocument();
    await userEvent.click(
      canvas.getByRole("button", { name: "Send review (2)" }),
    );
    await expect(args.review?.onSend).toHaveBeenCalled();
  },
};

// What the chips' tokens name: what an app looks up in its own data.
const resolveMention = mentionResolver({
  thread: (handle) =>
    handle === "8d21e0aa"
      ? { id: handle, label: "Fix the flaky queue test" }
      : null,
  tabs: [
    { id: "terminal:3f9a2c1b", kind: "terminal", title: "Terminal 2" },
    {
      id: "browser:c71b44e2",
      kind: "browser",
      title: "AI Leash",
      address: "http://localhost:1420/",
    },
  ],
  shells: [],
  background: [],
  actions: [],
  folder: (path) =>
    path === "src" ? [{ name: "TabDnd.tsx", isDir: false }] : [],
});

const MENTIONS =
  "See @terminal:3f9a2c1b, @thread:8d21e0aa and @src/TabDnd.tsx on " +
  "@browser:c71b44e2 and @terminal:deadbeef";

// Mentions are their tokens in the text, drawn as chips: each is one step for
// the caret, goes whole, and copies as its token.
export const Mentions: Story = {
  args: { value: MENTIONS, resolveMention },
  play: async ({ canvas, userEvent }) => {
    const text = canvas.getByRole("textbox", { name: "Message" });
    const inBox = within(text);
    for (const label of [
      "Terminal 2",
      "Fix the flaky queue test",
      "TabDnd.tsx",
      "AI Leash",
      // What's gone keeps its handle.
      "Terminal deadbeef (closed)",
    ]) {
      await expect(inBox.getByText(label)).toBeVisible();
    }
    await expect(messageText(text)).toBe(MENTIONS);
    // What tells the app's shortcuts this isn't the code editor.
    await expect(text.closest(".cm-editor")).toHaveAttribute(
      "data-message-field",
    );

    await userEvent.click(text);
    selectInMessage(text, MENTIONS.length);
    // One step over the whole chip, and Delete takes all of it.
    await userEvent.keyboard("{ArrowLeft}");
    const last = MENTIONS.length - "@terminal:deadbeef".length;
    await waitFor(() => expect(messageSelection(text)).toEqual([last, last]));
    await userEvent.keyboard("{Delete}");
    await waitFor(() =>
      expect(messageText(text)).toBe(MENTIONS.slice(0, last)),
    );
    await expect(inBox.queryByText("Terminal deadbeef (closed)")).toBeNull();

    // So does Backspace, and undo brings it back.
    const from = MENTIONS.indexOf("@thread:");
    const to = from + "@thread:8d21e0aa".length;
    selectInMessage(text, to);
    await userEvent.keyboard("{Backspace}");
    await waitFor(() =>
      expect(messageText(text)).not.toContain("@thread:8d21e0aa"),
    );
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() =>
      expect(messageText(text)).toBe(MENTIONS.slice(0, last)),
    );

    selectInMessage(text, from, to);
    const copied = await userEvent.copy();
    await expect(copied?.getData("text/plain")).toBe("@thread:8d21e0aa");
  },
};

// Ctrl+click (⌘+click on macOS) on a chip opens what it names; a plain click
// is the text's, and a chip that's gone opens nothing.
export const OpensMentions: Story = {
  args: { value: MENTIONS, resolveMention, onOpenMention: fn() },
  play: async ({ args, canvas, userEvent }) => {
    const text = canvas.getByRole("textbox", { name: "Message" });
    const chip = (label: string) => within(text).getByText(label);
    await userEvent.click(chip("Terminal 2"));
    await expect(args.onOpenMention).not.toHaveBeenCalled();

    await fireEvent.click(chip("Terminal 2"), { ctrlKey: true });
    await expect(args.onOpenMention).toHaveBeenLastCalledWith(
      { kind: "terminal", handle: "3f9a2c1b" },
      expect.objectContaining({ label: "Terminal 2" }),
    );
    await fireEvent.click(chip("Fix the flaky queue test"), { metaKey: true });
    await expect(args.onOpenMention).toHaveBeenLastCalledWith(
      { kind: "thread", handle: "8d21e0aa" },
      expect.objectContaining({ threadId: "8d21e0aa" }),
    );
    await fireEvent.click(chip("TabDnd.tsx"), { ctrlKey: true });
    await expect(args.onOpenMention).toHaveBeenLastCalledWith(
      { kind: "file", path: "src/TabDnd.tsx" },
      expect.objectContaining({ kind: "file" }),
    );
    await fireEvent.click(chip("AI Leash"), { ctrlKey: true });
    await expect(args.onOpenMention).toHaveBeenCalledTimes(4);

    await fireEvent.click(chip("Terminal deadbeef (closed)"), {
      ctrlKey: true,
    });
    await expect(args.onOpenMention).toHaveBeenCalledTimes(4);
    // The text is as it was.
    await expect(messageText(text)).toBe(MENTIONS);
  },
};

// A token is text while it's being typed, a chip once the caret moves on; one
// that's pasted is a chip at once.
export const TypedAndPasted: Story = {
  args: { resolveMention },
  play: async ({ canvas, userEvent }) => {
    const text = canvas.getByRole("textbox", { name: "Message" });
    const inBox = within(text);
    await userEvent.click(text);
    await userEvent.keyboard("@terminal:3f9a2c1b");
    await waitFor(() => expect(messageText(text)).toBe("@terminal:3f9a2c1b"));
    await expect(inBox.queryByText("Terminal 2")).toBeNull();
    await userEvent.keyboard(" ");
    await waitFor(() => expect(inBox.getByText("Terminal 2")).toBeVisible());

    await userEvent.paste("@browser:c71b44e2");
    await waitFor(() => expect(inBox.getByText("AI Leash")).toBeVisible());
    await userEvent.hover(inBox.getByText("AI Leash"));
    await waitFor(() =>
      expect(
        canvas.getByText("Browser tab · http://localhost:1420/"),
      ).toBeInTheDocument(),
    );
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

const OPEN_TAB = "@browser:c71b44e2 ";

// A Browser tab that can be closed while its mention is in the box.
function ClosingTab(props: ViewProps) {
  const [isClosed, setIsClosed] = useState(false);
  const closed = mentionResolver({
    thread: () => undefined,
    tabs: [],
    shells: [],
    background: [],
    actions: [],
    folder: () => undefined,
  });
  return (
    <VStack gap={2}>
      <Button label="Close the tab" onClick={() => setIsClosed(true)} />
      <Composer
        {...props}
        resolveMention={isClosed ? closed : resolveMention}
      />
    </VStack>
  );
}

// Deleting the last chip, gone or not, leaves nothing: not the space written
// after it, so the placeholder is back.
export const DeletedMention: Story = {
  args: { value: OPEN_TAB },
  render: (args) => <ClosingTab {...args} />,
  play: async ({ args, canvas, userEvent }) => {
    const text = canvas.getByRole("textbox", { name: "Message" });
    await userEvent.click(
      canvas.getByRole("button", { name: "Close the tab" }),
    );
    await expect(
      within(text).getByText("Browser tab c71b44e2 (closed)"),
    ).toBeVisible();

    const end = OPEN_TAB.length - 1;
    const deletions: [from: number, to: number, key: string][] = [
      [end, end, "{Backspace}"],
      [0, 0, "{Delete}"],
      [0, end, "{Backspace}"],
    ];
    await userEvent.click(text);
    for (const [from, to, key] of deletions) {
      selectInMessage(text, from, to);
      await userEvent.keyboard(key);
      await waitFor(() => expect(messageText(text)).toBe(""));
      await expect(args.onChange).toHaveBeenLastCalledWith("");
      await expect(text.querySelector(".cm-placeholder")).not.toBeNull();
      await userEvent.keyboard("{Control>}z{/Control}");
      await waitFor(() => expect(messageText(text)).toBe(OPEN_TAB));
    }
  },
};

const TERMINAL = "@terminal:3f9a2c1b";

// What an app does while something is dragged over the box, and on the drop.
function Dragging({
  dragged,
  ...props
}: ViewProps & { dragged: ComposerDrop }) {
  const [value, setValue] = useState(props.value);
  const [drop, setDrop] = useState<ComposerDrop | null>(null);
  const field = useRef<MessageFieldHandle>(null);
  const change = (next: string) => {
    setValue(next);
    props.onChange(next);
  };
  return (
    <VStack gap={2}>
      <Button label="Drag over" onClick={() => setDrop(dragged)} />
      <Button label="Drag away" onClick={() => setDrop(null)} />
      <Button
        label="Drop"
        onClick={() => {
          const el = field.current;
          setDrop(null);
          if (!el || dragged === "self") return;
          const at = el.selectionStart;
          change(insertMentionAt(el.value, at, dragged.token).text);
        }}
      />
      <ComposerView
        {...props}
        value={value}
        onChange={change}
        fieldRef={field}
        drop={drop}
        resolveMention={resolveMention}
      />
    </VStack>
  );
}

// The text as it's shown, the ghost included.
const shown = (text: Element) => text.querySelector(".cm-line")?.textContent;

// A terminal's tab over the box: its chip to be is at the caret, and isn't in
// the text until it's dropped, which puts it there.
export const DropAtCaret: Story = {
  args: { value: "Why does it fail in , again?" },
  render: (args) => <Dragging {...args} dragged={{ token: TERMINAL }} />,
  play: async ({ args, canvas, userEvent }) => {
    const text = canvas.getByRole("textbox", { name: "Message" });
    const press = (name: string) =>
      userEvent.click(canvas.getByRole("button", { name }));
    await userEvent.click(text);
    selectInMessage(text, "Why does it fail in ".length);

    await press("Drag over");
    await expect(shown(text)).toBe("Why does it fail in Terminal 2 , again?");
    await expect(messageText(text)).toBe(args.value);
    await expect(args.onChange).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(document.body).toHaveTextContent("Drop to mention Terminal 2"),
    );

    await press("Drag away");
    await expect(shown(text)).toBe(args.value);

    await press("Drag over");
    await press("Drop");
    await waitFor(() =>
      expect(messageText(text)).toBe(
        `Why does it fail in ${TERMINAL} , again?`,
      ),
    );
    await expect(text.querySelector(".al-drop-ghost")).toBeNull();
    await expect(within(text).getByText("Terminal 2")).toBeVisible();
  },
};

// A box never clicked takes it at the end; an empty one shows it in the
// placeholder's place.
export const DropAtEnd: Story = {
  args: { value: "Look at" },
  render: (args) => <Dragging {...args} dragged={{ token: TERMINAL }} />,
  play: async ({ args, canvas, userEvent }) => {
    const text = canvas.getByRole("textbox", { name: "Message" });
    const press = (name: string) =>
      userEvent.click(canvas.getByRole("button", { name }));
    await press("Drag over");
    await expect(shown(text)).toBe("Look at Terminal 2");
    await expect(messageText(text)).toBe("Look at");

    await press("Drag away");
    writeMessage(text, "");
    await press("Drag over");
    await expect(shown(text)).toBe("Terminal 2");
    await expect(text.querySelector(".cm-placeholder")).toBeNull();
    await expect(messageText(text)).toBe("");
    await expect(args.onChange).toHaveBeenLastCalledWith("");

    await press("Drag away");
    await expect(text.querySelector(".cm-placeholder")).not.toBeNull();
  },
};

// A thread over its own box: the box says why there's nothing to drop, in the
// placeholder's place or under what's written.
export const DropOnItsOwnThread: Story = {
  args: { value: "" },
  render: (args) => <Dragging {...args} dragged="self" />,
  play: async ({ canvas, userEvent }) => {
    const text = canvas.getByRole("textbox", { name: "Message" });
    const press = (name: string) =>
      userEvent.click(canvas.getByRole("button", { name }));
    const why = "A thread can't mention itself";
    await press("Drag over");
    await expect(text.querySelector(".cm-placeholder")).toHaveTextContent(why);
    await expect(text.querySelector(".al-drop-ghost")).toBeNull();
    await waitFor(() => expect(document.body).toHaveTextContent(why));
    await press("Drop");
    await expect(messageText(text)).toBe("");

    writeMessage(text, "Hello");
    await press("Drag over");
    await expect(text.querySelector(".al-drop-note")).toHaveTextContent(why);
    await expect(messageText(text)).toBe("Hello");
    await press("Drag away");
    await expect(text.querySelector(".al-drop-note")).toBeNull();
  },
};
