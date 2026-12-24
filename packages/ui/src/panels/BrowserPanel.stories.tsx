import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { expect, fireEvent, fn, waitFor } from "storybook/test";
import {
  BrowserPanel,
  type BrowserPanelProps,
  BrowserUnavailable,
} from "./BrowserPanel";

const styles = stylex.create({
  panel: { width: "26rem", height: "22rem" },
});

// A page's picture: what shows while a menu is over the native page.
const SNAPSHOT = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="416" height="310"><rect width="416" height="310" fill="#fff"/><text x="24" y="48" font-family="sans-serif" font-size="24">Example Domain</text></svg>',
)}`;

// A page as the app keeps it: going somewhere shows it, and dismissing the
// bar drops what was blocked.
function Demo(props: BrowserPanelProps) {
  const [url, setUrl] = useState(props.url);
  const [isNew, setIsNew] = useState(props.isNew);
  const [blocked, setBlocked] = useState(props.blocked);
  return (
    <VStack xstyle={styles.panel}>
      <BrowserPanel
        {...props}
        url={url}
        isNew={isNew}
        blocked={blocked}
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
    snapshot: null,
    pageRef: null,
    standInRef: null,
    onFocusPage: fn(),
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
    await expect(args.onFocusPage).toHaveBeenCalled();
  },
};

export const Loading: Story = {
  args: { isLoading: true },
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Stop" }));
    await expect(args.onHistory).toHaveBeenCalledWith("stop");
  },
};

// The page is hidden under a menu: its picture stands in. What's typed for the
// page meanwhile isn't a shortcut of the app's, but Ctrl+K still is.
export const UnderAMenu: Story = {
  args: { snapshot: SNAPSHOT },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const page = canvas.getByRole("group", { name: "Page: Guide" });
    await expect(page).toBe(canvasElement.querySelector("img")?.parentElement);
    const pressed: string[] = [];
    const onKeyDown = (e: KeyboardEvent) => pressed.push(e.key);
    document.addEventListener("keydown", onKeyDown);
    page.focus();
    await userEvent.keyboard("/a{Control>}k{/Control}");
    document.removeEventListener("keydown", onKeyDown);
    await expect(pressed).toEqual(["Control", "k"]);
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
      canvas.getByRole("group", { name: "Page: Guide" }),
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

export const Unavailable: Story = {
  render: () => <BrowserUnavailable />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/only available on Linux/)).toBeVisible();
  },
};
