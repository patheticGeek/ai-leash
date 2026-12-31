import type {
  BrowserDevice,
  BrowserDialog,
  BrowserInput,
} from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import { type ComponentProps, useRef, useState } from "react";
import {
  expect,
  fireEvent,
  fn,
  type Mock,
  spyOn,
  waitFor,
  within,
} from "storybook/test";
import {
  BrowserPanel,
  type BrowserPanelProps,
  BrowserUnavailable,
} from "./BrowserPanel";
import type { PageViewProps } from "./PageView";

const styles = stylex.create({
  panel: { width: "26rem", height: "22rem" },
});

// Something to look at: a drawn page, sent again whenever its box changes.
function drawPage(pointer: string): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = 416;
  canvas.height = 310;
  const ink = canvas.getContext("2d");
  if (!ink) return Promise.resolve(null);
  ink.fillStyle = "white";
  ink.fillRect(0, 0, canvas.width, canvas.height);
  ink.fillStyle = "black";
  ink.font = "24px sans-serif";
  ink.fillText("Example Domain", 24, 48);
  ink.font = "14px sans-serif";
  ink.fillText(pointer, 24, 80);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg"));
}

const followPictures: PageViewProps["followPictures"] = (draw) => {
  let isOver = false;
  drawPage("A page, as a picture").then((image) => {
    if (image && !isOver) void draw({ image, scale: 1 });
  });
  return () => {
    isOver = true;
  };
};

const device = (
  name: string,
  width: number,
  height: number,
  patch: Partial<BrowserDevice> = {},
): BrowserDevice => ({
  name,
  width,
  height,
  scale: 3,
  kind: "phone",
  isMobile: true,
  hasTouch: true,
  isCommon: true,
  ...patch,
});
const DEVICES = [
  device("iPhone SE", 375, 667, { scale: 2 }),
  device("iPhone 16", 393, 852),
  device("Pixel 9", 412, 924, { scale: 2.625 }),
  device("iPad Mini", 768, 1024, { scale: 2, kind: "tablet" }),
  device("iPhone XR", 414, 896, { scale: 2, isCommon: false }),
];

// A page as the app keeps it: going somewhere shows it, and dismissing the
// bar drops what was blocked. It asks its `dialog` when Enter is pressed in it.
function Demo({
  onInput,
  area = "side",
  ...props
}: Omit<BrowserPanelProps, "view"> &
  Pick<PageViewProps, "onInput"> &
  Partial<Pick<PageViewProps, "area">>) {
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [url, setUrl] = useState(props.url);
  const [isNew, setIsNew] = useState(props.isNew);
  const [blocked, setBlocked] = useState(props.blocked);
  const [dialog, setDialog] = useState<BrowserDialog | null>(null);
  const [pageSize, setPageSize] = useState(props.pageSize);
  const [agent, setAgent] = useState(props.agent);
  return (
    <VStack xstyle={styles.panel}>
      <BrowserPanel
        {...props}
        url={url}
        isNew={isNew}
        blocked={blocked}
        dialog={dialog}
        pageSize={pageSize}
        agent={
          agent && {
            ...agent,
            onTakeOver: () => {
              setAgent({ ...agent, control: "user" });
              agent.onTakeOver();
            },
            onHandBack: () => {
              setAgent({ ...agent, control: "agent", isWaiting: false });
              agent.onHandBack();
            },
          }
        }
        onPageSize={(size) => {
          setPageSize(size);
          props.onPageSize(size);
        }}
        view={{
          fieldRef,
          cursor: "default",
          area,
          onView: () => {},
          followPictures,
          onInput: (input) => {
            onInput(input);
            if (input.type === "key" && input.key === "Enter" && input.isDown) {
              setDialog(props.dialog);
            }
          },
          isAppShortcut: (e) => e.ctrlKey && e.key === "k",
        }}
        onAnswerDialog={(...answer) => {
          setDialog(null);
          props.onAnswerDialog(...answer);
        }}
        onGo={(to) => {
          setUrl(to);
          setIsNew(false);
          setBlocked(null);
          props.onGo(to);
        }}
        onDismissBlocked={() => {
          setBlocked(null);
          props.onDismissBlocked();
        }}
      />
    </VStack>
  );
}

const meta = {
  title: "Panels/BrowserPanel",
  component: Demo,
  args: {
    url: "https://docs.example.com/guide?page=2",
    isNew: false,
    title: "Guide",
    isLoading: false,
    canGoBack: true,
    canGoForward: false,
    error: null,
    blocked: null,
    dialog: null,
    pageSize: null,
    devices: DEVICES,
    onPageSize: fn(),
    onInput: fn(),
    onAnswerDialog: fn(),
    onGo: fn(),
    onOpenFile: fn(),
    onHistory: fn(),
    onRetry: fn(),
    onOpenExternal: fn(),
    onAllowOnce: fn(),
    onAlwaysAllow: fn(),
    onDismissBlocked: fn(),
    onOpenSettings: fn(),
  },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

// A new tab has the address focused; Enter opens it.
export const NewTab: Story = {
  args: { url: "", isNew: true, title: "", canGoBack: false },
  play: async ({ canvas, userEvent, args }) => {
    const address = canvas.getByLabelText("Address");
    await waitFor(() => expect(address).toHaveFocus());
    await expect(canvas.getByText("Open a page")).toBeInTheDocument();
    await expect(
      canvas.getByRole("button", { name: "Reload" }),
    ).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("localhost:3000{Enter}");
    await expect(args.onGo).toHaveBeenCalledWith("http://localhost:3000");
    await expect(canvas.queryByText("Open a page")).toBeNull();
  },
};

// There's no search engine: plain words say what an address looks like, and
// typing on clears that.
export const NotAnAddress: Story = {
  args: { url: "", isNew: true, title: "" },
  play: async ({ canvas, userEvent, args }) => {
    const address = canvas.getByLabelText("Address");
    await waitFor(() => expect(address).toHaveFocus());
    await userEvent.keyboard("weather{Enter}");
    await expect(args.onGo).not.toHaveBeenCalled();
    await expect(address).toHaveAttribute("aria-invalid", "true");
    await expect(
      canvas.getAllByText(/^This isn't an address/)[0],
    ).toBeInTheDocument();
    await userEvent.keyboard(".com");
    await expect(address).not.toHaveAttribute("aria-invalid", "true");
    await userEvent.keyboard("{Enter}");
    await expect(args.onGo).toHaveBeenCalledWith("https://weather.com");
  },
};

// The first letter isn't selected, and so typed over, when the window had no
// focus to report.
export const TypingWithoutFocus: Story = {
  play: async ({ canvas }) => {
    const address = canvas.getByLabelText<HTMLInputElement>("Address");
    fireEvent.change(address, { target: { value: "w" } });
    await expect(address).toHaveValue("w");
    await expect(address.selectionStart).toBe(address.selectionEnd);
  },
};

// At rest the address starts at the site's name; focused it's the whole URL,
// selected, and Esc puts it back. The toolbar is one tab stop.
export const Page: Story = {
  play: async ({ canvas, userEvent, args }) => {
    const address = canvas.getByLabelText<HTMLInputElement>("Address");
    await expect(address).toHaveValue("docs.example.com/guide?page=2");
    await userEvent.tab();
    await expect(canvas.getByRole("button", { name: "Back" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onHistory).toHaveBeenLastCalledWith("back");
    await userEvent.click(address);
    await expect(address).toHaveValue(args.url);
    await expect(address.selectionStart).toBe(0);
    await expect(address.selectionEnd).toBe(args.url.length);
    await userEvent.keyboard("elsewhere");
    await expect(address).toHaveValue("elsewhere");
    await userEvent.keyboard("{Escape}");
    await expect(address).toHaveValue(args.url);
    await userEvent.click(canvas.getByRole("button", { name: "Reload" }));
    await expect(args.onHistory).toHaveBeenLastCalledWith("reload");
    await expect(address).toHaveValue("docs.example.com/guide?page=2");
    await userEvent.click(
      canvas.getByRole("button", { name: "Open in system browser" }),
    );
    await expect(args.onOpenExternal).toHaveBeenCalled();
    await userEvent.tab();
    await expect(
      canvas.getByRole("textbox", { name: "Page: Guide" }),
    ).toHaveFocus();
  },
};

// A device brings its size, pixels and touch; typing a size makes it one of the
// user's own, and the page can go back to its tab's.
// An HTML file of the project: its path for an address, and its source.
export const HtmlFile: Story = {
  args: {
    url: "/home/me/shop/mockups/login.html",
    file: { shownPath: "mockups/login.html", onViewSource: fn() },
    title: "Log in",
  },
  play: async ({ canvas, userEvent, args }) => {
    const address = canvas.getByLabelText<HTMLInputElement>("Address");
    await expect(address).toHaveValue("mockups/login.html");
    await userEvent.click(address);
    await expect(address).toHaveValue("/home/me/shop/mockups/login.html");
    await expect(
      canvas.getByRole("button", { name: /^Page size/ }),
    ).toBeEnabled();
    await userEvent.click(canvas.getByRole("button", { name: "View source" }));
    await expect(args.file?.onViewSource).toHaveBeenCalled();
  },
};

export const PageSize: Story = {
  play: async ({ canvas, userEvent, args }) => {
    const body = within(document.body);
    await userEvent.click(
      canvas.getByRole("button", { name: "Page size: fit tab" }),
    );
    const radio = (name: RegExp) => body.findByRole("radio", { name });
    await expect(await radio(/^Fit tab/)).toBeChecked();
    await expect(body.queryByRole("switch", { name: "Touch" })).toBeNull();

    await userEvent.click(await radio(/^Pixel 9/));
    const pixel = {
      device: "Pixel 9",
      width: 412,
      height: 924,
      scale: 2.625,
      hasTouch: true,
      zoom: null,
    };
    await expect(args.onPageSize).toHaveBeenLastCalledWith(pixel);
    await expect(
      canvas.getByRole("button", { name: /^Page size: Pixel 9, 412 × 924/ }),
    ).toBeInTheDocument();
    await expect(body.getByRole("radio", { name: "2.625×" })).toBeChecked();
    await expect(body.getByRole("switch", { name: "Touch" })).toBeChecked();

    await userEvent.click(body.getByRole("button", { name: "Rotate" }));
    const turned = { ...pixel, width: 924, height: 412 };
    await expect(args.onPageSize).toHaveBeenLastCalledWith(turned);
    await userEvent.click(body.getByRole("radio", { name: "50%" }));
    await expect(args.onPageSize).toHaveBeenLastCalledWith({
      ...turned,
      zoom: 0.5,
    });

    const width = body.getByRole("spinbutton", { name: "Width" });
    await userEvent.clear(width);
    await userEvent.type(width, "20000{Enter}");
    await expect(args.onPageSize).toHaveBeenLastCalledWith({
      ...turned,
      device: null,
      width: 9999,
      zoom: 0.5,
    });
    await expect(await radio(/^Custom/)).toBeChecked();

    await userEvent.click(body.getByRole("button", { name: "More devices" }));
    await expect(await radio(/^iPhone XR/)).toBeInTheDocument();
    await userEvent.click(await radio(/^Fit tab/));
    await expect(args.onPageSize).toHaveBeenLastCalledWith(null);
  },
};

// Drawn at half its size, a place on the picture is twice as far on the page.
export const OnAPhone: Story = {
  args: {
    pageSize: {
      device: "iPhone 16",
      width: 393,
      height: 852,
      scale: 3,
      hasTouch: true,
      zoom: 0.5,
    },
  },
  play: async ({ canvas, args }) => {
    const page = canvas.getByRole("textbox", { name: "Page: Guide" });
    const { left, top } = page.getBoundingClientRect();
    fireEvent.mouseMove(page, { clientX: left + 50, clientY: top + 20 });
    await expect(inputs(args.onInput, "mouse")).toMatchObject([
      { action: "move", x: 100, y: 40 },
    ]);
  },
};

export const Loading: Story = {
  args: { isLoading: true },
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Stop" }));
    await expect(args.onHistory).toHaveBeenCalledWith("stop");
  },
};

function MovedDemo(props: ComponentProps<typeof Demo>) {
  const [area, setArea] = useState("side");
  return (
    <>
      <Button label="Move" onClick={() => setArea("center")} />
      <Demo {...props} area={area} />
    </>
  );
}

// WebKit empties a canvas that's moved, and a still page sends no new picture.
export const Moved: Story = {
  render: (args) => <MovedDemo {...args} />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const picture = canvasElement.querySelector("canvas");
    const drawImage = fn();
    // The tests' DOM can't draw.
    const getContext = spyOn(HTMLCanvasElement.prototype, "getContext");
    getContext.mockReturnValue({
      drawImage,
    } as unknown as RenderingContext & GPUCanvasContext);
    await userEvent.click(canvas.getByRole("button", { name: "Move" }));
    getContext.mockRestore();
    await expect(drawImage.mock.calls).toEqual([[picture, 0, 0]]);
  },
};

const inputs = (onInput: unknown, type: BrowserInput["type"]) =>
  (onInput as Mock<PageViewProps["onInput"]>).mock.calls
    .map(([input]) => input)
    .filter((input) => input.type === type);

// The page takes every key but the app's own shortcuts, Tab and `/` too. What's
// copied elsewhere comes as text, since the page's browser has a clipboard of
// its own.
export const Typing: Story = {
  play: async ({ canvas, userEvent, args }) => {
    const page = canvas.getByRole("textbox", { name: "Page: Guide" });
    const pressed: string[] = [];
    const onKeyDown = (e: KeyboardEvent) => pressed.push(e.key);
    document.addEventListener("keydown", onKeyDown);
    page.focus();
    await userEvent.keyboard("/A{Tab}{Control>}k{/Control}");
    document.removeEventListener("keydown", onKeyDown);
    await expect(pressed).toEqual(["k"]);
    await expect(page).toHaveFocus();
    const down = inputs(args.onInput, "key").filter(
      (input) => input.type === "key" && input.isDown,
    );
    await expect(down).toMatchObject([
      { key: "/" },
      { key: "A" },
      { key: "Tab" },
      { key: "Control" },
    ]);

    const clipboardData = { getData: () => "pasted\ntext" };
    fireEvent.keyDown(page, { key: "v", ctrlKey: true });
    fireEvent.paste(page, { clipboardData });
    // An input method's, whose events the tests' DOM doesn't have.
    for (const [type, data] of [
      ["compositionstart", ""],
      ["compositionupdate", "に"],
      ["compositionend", "日"],
    ]) {
      const event = new Event(type, { bubbles: true });
      fireEvent(page, Object.assign(event, { data }));
    }
    await expect(inputs(args.onInput, "composing")).toEqual([
      { type: "composing", text: "に" },
    ]);
    await expect(inputs(args.onInput, "text")).toEqual([
      { type: "text", text: "pasted\ntext" },
      { type: "text", text: "日" },
    ]);
    await expect(inputs(args.onInput, "key")).not.toContainEqual(
      expect.objectContaining({ key: "v", isDown: true }),
    );
  },
};

// A button held is followed out of the page, until it's let go.
export const Pointing: Story = {
  play: async ({ canvas, args }) => {
    const page = canvas.getByRole("textbox", { name: "Page: Guide" });
    fireEvent.mouseMove(page);
    fireEvent.mouseDown(page, { button: 0, buttons: 1, detail: 2 });
    fireEvent.mouseMove(document.body, { buttons: 1 });
    fireEvent.mouseUp(document.body, { button: 0, buttons: 0 });
    fireEvent.mouseMove(document.body);
    await expect(inputs(args.onInput, "mouse")).toMatchObject([
      { action: "move", buttons: 0 },
      { action: "down", buttons: 1, clicks: 2 },
      { action: "move", buttons: 1 },
      { action: "up", buttons: 0 },
    ]);
    fireEvent.wheel(page, { deltaY: 40 });
    await expect(inputs(args.onInput, "wheel")).toMatchObject([
      { deltaX: 0, deltaY: 40 },
    ]);
  },
};

// The page waits for an answer: the keyboard goes there, and back after it.
export const Asking: Story = {
  args: {
    dialog: {
      kind: "confirm",
      message: "Delete this draft?",
      defaultText: "",
    },
  },
  play: async ({ canvas, userEvent, args }) => {
    const page = canvas.getByRole("textbox", { name: "Page: Guide" });
    page.focus();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("docs.example.com says")).toBeInTheDocument();
    await expect(canvas.getByText("Delete this draft?")).toBeInTheDocument();
    await expect(canvas.getByRole("button", { name: "OK" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onAnswerDialog).toHaveBeenCalledWith(true, null);
    await expect(canvas.queryByText("Delete this draft?")).toBeNull();
    await expect(page).toHaveFocus();
  },
};

export const AskingForText: Story = {
  args: {
    dialog: { kind: "prompt", message: "Your name?", defaultText: "Sam" },
  },
  play: async ({ canvas, userEvent, args }) => {
    canvas.getByRole("textbox", { name: "Page: Guide" }).focus();
    await userEvent.keyboard("{Enter}");
    const answer = canvas.getByLabelText("Answer");
    await expect(answer).toHaveFocus();
    await expect(answer).toHaveValue("Sam");
    await userEvent.keyboard("my{Enter}");
    await expect(args.onAnswerDialog).toHaveBeenLastCalledWith(true, "Sammy");
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByLabelText("Answer")).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect(args.onAnswerDialog).toHaveBeenLastCalledWith(false, null);
  },
};

// A user name in the URL can't pass for the site.
export const MisleadingAddress: Story = {
  args: { url: "https://github.com@login.example.net/github.com" },
  play: async ({ canvas }) => {
    await expect(canvas.getByLabelText("Address")).toHaveValue(
      "login.example.net/github.com",
    );
  },
};

export const Failed: Story = {
  args: {
    url: "http://localhost:3000/",
    title: "",
    error: "Nothing answers at localhost:3000. Is the server running?",
  },
  play: async ({ canvas, userEvent, args }) => {
    await expect(
      canvas.getByText("Couldn't open this page"),
    ).toBeInTheDocument();
    await userEvent.tab();
    await userEvent.tab();
    await expect(
      canvas.getByRole("button", { name: "Try again" }),
    ).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onRetry).toHaveBeenCalled();
  },
};

export const Blocked: Story = {
  args: {
    url: "https://example.org/docs",
    title: "",
    blocked: {
      url: "https://example.org/docs",
      host: "example.org",
      isInPage: false,
    },
  },
  play: async ({ canvas, userEvent, args }) => {
    await expect(
      canvas.getByText("example.org isn't on your allow list"),
    ).toBeInTheDocument();
    await userEvent.tab();
    await userEvent.tab();
    await expect(
      canvas.getByRole("button", { name: "Allow once" }),
    ).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onAllowOnce).toHaveBeenCalled();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(args.onAlwaysAllow).toHaveBeenCalled();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(args.onOpenSettings).toHaveBeenCalled();
  },
};

// A look-alike: Cyrillic letters, shown as what they really are.
export const BlockedLookalike: Story = {
  args: {
    url: "https://xn--e1awd7f.com/",
    blocked: {
      url: "https://xn--e1awd7f.com/",
      host: "xn--e1awd7f.com",
      isInPage: false,
    },
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("xn--e1awd7f.com isn't on your allow list"),
    ).toBeInTheDocument();
    await expect(
      canvas.getByText(/letters from other alphabets/),
    ).toBeInTheDocument();
  },
};

// Nothing the user could allow would open it.
export const NeverOpens: Story = {
  args: {
    url: "file:///etc/hosts",
    blocked: { url: "file:///etc/hosts", host: "", isInPage: false },
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("This address can't open here"),
    ).toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: "Always allow" }),
    ).toBeNull();
  },
};

// The open page tried to go somewhere: it stays, with a bar above it.
export const BlockedInPage: Story = {
  args: {
    blocked: {
      url: "https://example.org/",
      host: "example.org",
      isInPage: true,
    },
  },
  play: async ({ canvas, userEvent, args }) => {
    await expect(canvas.getByText("Blocked example.org")).toBeInTheDocument();
    await expect(
      canvas.getByRole("textbox", { name: "Page: Guide" }),
    ).toBeInTheDocument();
    canvas.getByRole("button", { name: "Allow once" }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onAllowOnce).toHaveBeenCalled();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(args.onAlwaysAllow).toHaveBeenCalled();
    await userEvent.tab();
    await expect(canvas.getByRole("button", { name: "Dismiss" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onDismissBlocked).toHaveBeenCalled();
    await expect(canvas.queryByText("Blocked example.org")).toBeNull();
  },
};

const AGENTS_SIZE = {
  device: null,
  width: 1280,
  height: 720,
  scale: 1,
  hasTouch: false,
  zoom: null,
};
const agent = {
  control: "agent",
  isWaiting: false,
  lastAction: { text: 'Clicked button "Save"', number: 3, at: [640, 360] },
  onTakeOver: fn(),
  onHandBack: fn(),
} satisfies BrowserPanelProps["agent"];

// A tab an agent uses can only be looked at until it's taken over, and again once
// it's handed back. Clicking it says so, and no input gets to the page.
export const AgentsPage: Story = {
  args: { pageSize: AGENTS_SIZE, agent },
  play: async ({ canvas, userEvent, args }) => {
    const page = canvas.getByRole("textbox", { name: "Page: Guide" });
    const address = canvas.getByLabelText("Address");
    await expect(canvas.getByText('Clicked button "Save"')).toBeVisible();
    await expect(address).toHaveAttribute("readonly");
    await expect(
      canvas.getByRole("button", { name: "Reload" }),
    ).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(page);
    await expect(canvas.getByText("Take over to use the page")).toBeVisible();
    await expect(page).not.toHaveFocus();
    fireEvent.wheel(page, { deltaY: 40 });
    fireEvent.keyDown(page, { key: "a" });
    fireEvent.input(page, { target: { value: "a" } });
    await expect(args.onInput).not.toHaveBeenCalled();

    canvas.getByRole("button", { name: "Take over" }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(args.agent?.onTakeOver).toHaveBeenCalled();
    await expect(canvas.getByText("You're in control")).toBeVisible();
    await expect(address).not.toHaveAttribute("readonly");
    fireEvent.mouseDown(page, { button: 0, buttons: 1 });
    await expect(args.onInput).toHaveBeenCalled();

    canvas.getByRole("button", { name: "Hand back" }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(args.agent?.onHandBack).toHaveBeenCalled();
    await expect(page).toHaveAttribute("readonly");
  },
};

// The agent finishes what it had begun first.
export const AgentsPageTaking: Story = {
  args: { pageSize: AGENTS_SIZE, agent: { ...agent, control: "taking" } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/^Finishing what it began/)).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Take over" }),
    ).toHaveAttribute("aria-busy", "true");
  },
};

export const AgentWaits: Story = {
  args: {
    pageSize: AGENTS_SIZE,
    agent: { ...agent, control: "user", isWaiting: true },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("The agent is waiting")).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Hand back" }),
    ).toBeVisible();
  },
};

// How big it's drawn is the user's, whoever has the page.
export const AgentsPageSize: Story = {
  args: { pageSize: AGENTS_SIZE, agent },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: /^Page size/ }));
    const body = within(document.body);
    await expect(await body.findByRole("radio", { name: "50%" })).toBeVisible();
    await expect(body.queryByRole("spinbutton", { name: "Width" })).toBeNull();
    await expect(body.queryByRole("radio", { name: /^Fit tab/ })).toBeNull();
  },
};

// It has opened the tab, and not yet a page in it.
export const AgentHasNoPage: Story = {
  args: { url: "", isNew: true, title: "", agent },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No page is open")).toBeVisible();
    // The user may be typing a message.
    await expect(canvas.getByLabelText("Address")).not.toHaveFocus();
    // As big as the tab, which leaves nothing to choose.
    await expect(
      canvas.getByRole("button", { name: /^Page size/ }),
    ).toHaveAttribute("aria-disabled", "true");
    await expect(
      canvas.getByRole("button", { name: "Take over" }),
    ).toBeVisible();
  },
};

export const Unavailable: Story = {
  render: ({ onOpenSettings }) => (
    <BrowserUnavailable onOpenSettings={onOpenSettings} />
  ),
  play: async ({ canvas, userEvent, args }) => {
    await expect(canvas.getByText(/none was found/)).toBeVisible();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(args.onOpenSettings).toHaveBeenCalled();
  },
};

export const UnavailableForAFile: Story = {
  args: { file: { shownPath: "", onViewSource: fn() } },
  render: ({ onOpenSettings, onOpenExternal, file }) => (
    <BrowserUnavailable
      onOpenSettings={onOpenSettings}
      file={file && { ...file, onOpenExternal }}
    />
  ),
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.click(canvas.getByRole("button", { name: "View source" }));
    await expect(args.file?.onViewSource).toHaveBeenCalled();
    await userEvent.click(
      canvas.getByRole("button", { name: "Open in system browser" }),
    );
    await expect(args.onOpenExternal).toHaveBeenCalled();
  },
};
