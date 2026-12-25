import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import { expect, fn } from "storybook/test";
import { HtmlFilePanel, type HtmlFilePanelProps } from "./HtmlFilePanel";

const styles = stylex.create({
  // The side panel's default width.
  panel: { width: "22.5rem", height: "18rem" },
});

function Demo(props: HtmlFilePanelProps) {
  return (
    <VStack xstyle={styles.panel}>
      <HtmlFilePanel {...props} />
    </VStack>
  );
}

const meta = {
  title: "Panels/HtmlFilePanel",
  component: Demo,
  args: {
    title: "login.html",
    path: "/r/mockups/login.html",
    shownPath: "mockups/login.html",
    src: "about:blank",
    loadKey: "0",
    canGoBack: true,
    canGoForward: false,
    onBack: fn(),
    onForward: fn(),
    onPage: fn(),
    onLink: fn(),
    onFile: fn(),
    onReload: fn(),
    onViewSource: fn(),
    onGo: fn(),
    onOpenFile: fn(),
    onOpenExternal: fn(),
  },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

// The path reads from the project's folder, and in full while it's edited.
export const Address: Story = {
  play: async ({ canvas, userEvent, args }) => {
    const address = canvas.getByLabelText("Address");
    await expect(address).toHaveValue("mockups/login.html");
    // Everything fits the side panel's default width.
    const last = canvas.getByRole("button", { name: "Open in system browser" });
    await expect(last.getBoundingClientRect().right).toBeLessThanOrEqual(
      canvas.getByRole("toolbar").getBoundingClientRect().right,
    );
    await userEvent.click(address);
    await expect(address).toHaveValue("/r/mockups/login.html");
    await userEvent.clear(address);
    await userEvent.keyboard("/r/my page.html{Enter}");
    await expect(args.onOpenFile).toHaveBeenCalledWith(
      "file:///r/my%20page.html",
    );
    await userEvent.clear(address);
    await userEvent.keyboard("localhost:3000{Enter}");
    await expect(args.onGo).toHaveBeenCalledWith("http://localhost:3000");
  },
};

export const Buttons: Story = {
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.click(canvas.getByRole("button", { name: "View source" }));
    await expect(args.onViewSource).toHaveBeenCalledOnce();
    await userEvent.click(canvas.getByRole("button", { name: "Reload" }));
    await expect(args.onReload).toHaveBeenCalledOnce();
    await userEvent.click(
      canvas.getByRole("button", { name: "Open in system browser" }),
    );
    await expect(args.onOpenExternal).toHaveBeenCalledOnce();
  },
};

export const Unreadable: Story = {
  args: { src: null, error: "No such file" },
  play: async ({ canvas, userEvent, args }) => {
    await expect(canvas.getByText(/No such file/)).toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: /try again/i }));
    await expect(args.onReload).toHaveBeenCalledOnce();
  },
};

export const History: Story = {
  play: async ({ canvas, userEvent, args }) => {
    // What the app's script in a page says once it loads.
    const data = {
      alProjectPage: {
        kind: "page",
        url: "project-page://p.localhost/login.html",
        path: "/login.html",
      },
    };
    const frame = canvas.getByTitle<HTMLIFrameElement>("login.html");
    const say = (source: Window | null) =>
      window.dispatchEvent(new MessageEvent("message", { data, source }));
    say(window);
    await expect(args.onPage).not.toHaveBeenCalled();
    say(frame.contentWindow);
    await expect(args.onPage).toHaveBeenCalledWith(
      "project-page://p.localhost/login.html",
      "/login.html",
    );
    await userEvent.click(canvas.getByRole("button", { name: "Back" }));
    await expect(args.onBack).toHaveBeenCalled();
    await expect(
      canvas.getByRole("button", { name: "Forward" }),
    ).toHaveAttribute("aria-disabled", "true");
  },
};
