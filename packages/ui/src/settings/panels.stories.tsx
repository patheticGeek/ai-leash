import type { Connectivity, Preferences } from "@ai-leash/core/types";
import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactNode, useState } from "react";
import { expect, fn, screen, waitFor } from "storybook/test";
import { createStaticUiHost, UiHostProvider } from "../host";
import { AboutSettings } from "./AboutSettings";
import { BoardSettings } from "./BoardSettings";
import { BrowserSettings } from "./BrowserSettings";
import { ConnectivitySettings } from "./ConnectivitySettings";
import { CrashLogSettings } from "./CrashLogSettings";
import { DebugSettings } from "./DebugSettings";
import { EditorSettings } from "./EditorSettings";
import { FilesSettings } from "./FilesSettings";
import { FontsSettings } from "./FontsSettings";
import type { PreferencesProps } from "./preferencesProps";
import { TerminalSettings } from "./TerminalSettings";
import { ThreadSettings } from "./ThreadSettings";

const PREFERENCES = {
  composeMode: false,
  composerMaxRows: 6,
  transcriptWidth: "md",
  collapseFinishedTurns: true,
  showNewThreadHints: true,
  autoResumeOnLimit: true,
  pickedWorktrees: "ask",
  sidebarLayout: "project",
  sidebarTaskThreads: "all",
  notificationsEnabled: false,
  notifyOnComplete: true,
  notifyOnFailed: true,
  notifyOnUsageLimit: true,
  notifyOnPrompts: true,
  notificationSound: true,
  notifyAttention: true,
  debugModeEnabled: false,
  debugShowIds: false,
  ideCommand: "",
  terminalScrollbackLines: 5000,
  htmlOpensAs: "preview",
  boardSort: "created-desc",
  boardToolNames: true,
  uiFontFamily: "",
  codeFontFamily: "",
  uiFontSize: 14,
  codeFontSize: 12,
} satisfies Partial<Preferences>;

type Props = PreferencesProps<keyof typeof PREFERENCES>;

// The preferences an app would keep, changed as the panel asks.
function Demo({
  panel,
  onChange,
}: {
  panel: (props: Props) => ReactNode;
  onChange: (patch: Partial<Preferences>) => void;
}) {
  const [values, setValues] = useState<Props["values"]>(PREFERENCES);
  return (
    <VStack gap={2}>
      {panel({
        values,
        onChange: (patch) => {
          setValues((v) => ({ ...v, ...patch }));
          onChange(patch);
        },
      })}
    </VStack>
  );
}

const meta = {
  title: "Settings/Panels",
  component: Demo,
  args: { onChange: fn(), panel: (() => null) as (props: Props) => ReactNode },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

const KEYS = { enter: "Enter", newLine: "Shift+Enter", send: "Ctrl+Enter" };

// Space flips a switch; the notification triggers wait for the master one.
export const Thread: Story = {
  args: { panel: (props) => <ThreadSettings {...props} keys={KEYS} /> },
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.tab();
    await expect(
      canvas.getByRole("switch", { name: "Compose mode" }),
    ).toHaveFocus();
    await userEvent.keyboard(" ");
    await expect(args.onChange).toHaveBeenCalledWith({ composeMode: true });
    const triggers = () =>
      [
        "Thread finished",
        "Thread failed",
        "Usage limit reached",
        "Questions and permission requests",
      ].map((name) => canvas.getByRole("switch", { name }));
    for (const trigger of triggers()) {
      await expect(trigger).toHaveAttribute("aria-disabled", "true");
    }
    canvas.getByRole("switch", { name: "Show notifications" }).focus();
    await userEvent.keyboard(" ");
    for (const trigger of triggers()) {
      await expect(trigger).not.toHaveAttribute("aria-disabled", "true");
    }
    await userEvent.click(triggers()[3]);
    await expect(args.onChange).toHaveBeenCalledWith({
      notifyOnPrompts: false,
    });
    const worktrees = canvas.getAllByLabelText(/^Worktrees you picked/);
    await expect(worktrees[0]).toHaveTextContent("Ask each time (default)");
    worktrees[0].focus();
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("option", { name: "Remove worktree" });
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(args.onChange).toHaveBeenCalledWith({
      pickedWorktrees: "remove",
    });
  },
};

export const Board: Story = {
  args: { panel: (props) => <BoardSettings {...props} /> },
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.tab();
    await expect(canvas.getAllByLabelText("Default sort")[0]).toHaveTextContent(
      "Newest first (default)",
    );
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("option", { name: "Manual order" });
    await userEvent.keyboard("{ArrowUp}{Enter}");
    await expect(args.onChange).toHaveBeenCalledWith({ boardSort: "manual" });
    canvas.getByRole("switch", { name: "Show tool names" }).focus();
    await userEvent.keyboard(" ");
    await expect(args.onChange).toHaveBeenCalledWith({ boardToolNames: false });
  },
};

export const Debug: Story = {
  args: { panel: (props) => <DebugSettings {...props} /> },
  play: async ({ userEvent, args }) => {
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.keyboard(" ");
    await expect(args.onChange).toHaveBeenCalledWith({ debugShowIds: true });
  },
};

// Whatever comes back of what's typed, the field has it as typed until it loses
// focus.
export const Editor: Story = {
  args: {
    panel: ({ values, ...props }) => (
      <EditorSettings
        {...props}
        values={{ ideCommand: values.ideCommand?.trim() }}
      />
    ),
  },
  play: async ({ canvas, userEvent, args }) => {
    const field = canvas.getByLabelText("Editor command");
    await userEvent.tab();
    await userEvent.keyboard("zed ");
    await expect(field).toHaveValue("zed ");
    await expect(args.onChange).toHaveBeenLastCalledWith({
      ideCommand: "zed ",
    });
    await userEvent.keyboard("-n ");
    await expect(field).toHaveValue("zed -n ");
    await userEvent.tab();
    await expect(field).toHaveValue("zed -n");
  },
};

export const Terminal: Story = {
  args: { panel: (props) => <TerminalSettings {...props} /> },
  play: async ({ canvas }) => {
    await expect(canvas.getAllByLabelText("Scrollback")[0]).toHaveTextContent(
      "5,000 lines (default)",
    );
  },
};

export const Fonts: Story = {
  args: {
    panel: (props) => (
      <FontsSettings
        {...props}
        isLoading={false}
        fonts={[
          { family: "Inter", monospaced: false },
          { family: "Fira Code", monospaced: true },
        ]}
      />
    ),
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getAllByLabelText("Interface font family")[0],
    ).toHaveTextContent("Instrument Sans");
    await expect(
      canvas.getAllByLabelText("Code text size")[0],
    ).toHaveTextContent("12 px (default)");
  },
};

const saveExclude = fn(async (patterns: string[]) => {
  if (patterns.includes("[")) throw "“[” isn't a valid pattern";
});

// HTML opens as Preview until it's switched, with the arrows. The patterns save
// when their field loses focus; a rejected one is said under it.
export const Files: Story = {
  args: {
    panel: (props) => (
      <FilesSettings
        {...props}
        watcherExclude={["dist/**"]}
        onSave={saveExclude}
      />
    ),
  },
  play: async ({ canvas, userEvent, args }) => {
    const choice = (name: string) => canvas.getByRole("radio", { name });
    await expect(choice("Preview")).toBeChecked();
    await userEvent.tab();
    await expect(choice("Preview")).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await expect(args.onChange).toHaveBeenLastCalledWith({
      htmlOpensAs: "source",
    });
    await expect(choice("Source")).toBeChecked();
    await userEvent.tab();
    const field = canvas.getByLabelText("Excluded from watching");
    await expect(field).toHaveFocus();
    await userEvent.keyboard("{Control>}{End}{/Control}{Enter}[[");
    await expect(saveExclude).not.toHaveBeenCalled();
    await userEvent.tab();
    await expect(saveExclude).toHaveBeenLastCalledWith(["dist/**", "["]);
    await expect(
      await canvas.findByText("“[” isn't a valid pattern"),
    ).toBeInTheDocument();
  },
};

const OFF: Connectivity = {
  isEnabled: false,
  isDiscoverable: false,
  sends: { finished: true, failed: true, usageLimit: true, prompts: true },
  deviceName: "",
  defaultName: "studio-laptop (dev)",
  requests: [],
  phones: [],
};

const change = fn();
const answerRequest = fn();
const removePhone = fn();
const changeAccess = fn();

const PIXEL = {
  id: "pixel",
  name: "Pixel 9",
  isConnected: true,
  pairedAt: Date.UTC(2026, 10, 1, 12) / 1000,
  lastSeenAt: Date.UTC(2026, 11, 20, 12) / 1000,
  access: "read" as const,
};

// Stands in for the server: on, it has an address; allowing a request pairs
// the phone, which ends being found.
function ConnectivityDemo({ initial }: { initial: Connectivity }) {
  const [connectivity, setConnectivity] = useState(initial);
  const { requests, phones, isDiscoverable } = connectivity;
  const set = (patch: Partial<Connectivity>) =>
    setConnectivity((c) => ({ ...c, ...patch }));
  return (
    <ConnectivitySettings
      connectivity={connectivity}
      onChange={({ sends, ...patch }) => {
        change({ ...patch, ...(sends && { sends }) });
        const isEnabled = patch.isEnabled ?? connectivity.isEnabled;
        set({
          ...patch,
          sends: { ...connectivity.sends, ...sends },
          lanAddress: isEnabled ? "192.168.1.20:41234" : undefined,
        });
      }}
      onAnswerRequest={(id, isAllowed) => {
        answerRequest(id, isAllowed);
        const request = requests.find((r) => r.id === id);
        set({
          requests: requests.filter((r) => r.id !== id),
          isDiscoverable: isDiscoverable && !isAllowed,
          phones:
            request && isAllowed
              ? [...phones, { ...PIXEL, id, name: request.name }]
              : phones,
        });
      }}
      onAccessChange={(id, access) => {
        changeAccess(id, access);
        set({
          phones: phones.map((phone) =>
            phone.id === id ? { ...phone, access } : phone,
          ),
        });
      }}
      onRemove={(id) => {
        removePhone(id);
        set({ phones: phones.filter((phone) => phone.id !== id) });
      }}
    />
  );
}

// The name is saved when the field loses focus; being found needs connections
// allowed.
export const ConnectivityPanel: Story = {
  args: { panel: () => <ConnectivityDemo initial={OFF} /> },
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    const name = canvas.getByLabelText("Device name");
    await expect(name).toHaveFocus();
    await expect(name).toHaveAttribute("placeholder", "studio-laptop (dev)");
    await expect(
      canvas.getByText(/it's “studio-laptop \(dev\)”/),
    ).toBeVisible();
    await userEvent.keyboard("Desk");
    await expect(change).not.toHaveBeenCalled();
    await expect(canvas.getByText(/None yet/)).toBeVisible();
    const find = canvas.getByRole("switch", {
      name: "Let other devices find this computer",
    });
    await expect(find).toHaveAttribute("aria-disabled", "true");
    await userEvent.tab();
    await expect(change).toHaveBeenCalledWith({ deviceName: "Desk" });
    await userEvent.keyboard(" ");
    await expect(
      canvas.getByText(/Listening on 192\.168\.1\.20:41234/),
    ).toBeVisible();
    await expect(find).not.toHaveAttribute("aria-disabled", "true");
    await expect(find).not.toBeChecked();
    await userEvent.tab();
    await userEvent.keyboard(" ");
    await expect(find).toBeChecked();
  },
};

// Only while phones can connect; each is its own switch.
export const SendToPhones: Story = {
  args: { panel: () => <ConnectivityDemo initial={OFF} /> },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.queryByText("Send to phones")).toBeNull();
    canvas
      .getByRole("switch", { name: "Allow connections from other devices" })
      .focus();
    await userEvent.keyboard(" ");
    await expect(canvas.getByText("Send to phones")).toBeVisible();
    const kinds = [
      ["Thread finished", "finished"],
      ["Thread failed", "failed"],
      ["Usage limit reached", "usageLimit"],
      ["Questions and permission requests", "prompts"],
    ];
    canvas.getByRole("switch", { name: kinds[0][0] }).focus();
    for (const [name, key] of kinds) {
      const kind = canvas.getByRole("switch", { name });
      await expect(kind).toHaveFocus();
      await expect(kind).toBeChecked();
      await userEvent.keyboard(" ");
      await expect(change).toHaveBeenLastCalledWith({
        sends: { [key]: false },
      });
      await expect(kind).not.toBeChecked();
      await userEvent.tab();
    }
  },
};

// One phone is denied, the other allowed and so paired.
export const ConnectRequests: Story = {
  args: {
    panel: () => (
      <ConnectivityDemo
        initial={{
          ...OFF,
          isEnabled: true,
          isDiscoverable: true,
          lanAddress: "192.168.1.20:41234",
          requests: [
            {
              id: "unknown",
              name: "Somebody's phone",
              address: "192.168.1.66",
            },
            { id: "new", name: "Pixel 9", address: "192.168.1.30" },
          ],
        }}
      />
    ),
  },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText(/from 192\.168\.1\.66/)).toBeVisible();
    canvas.getByRole("button", { name: "Deny Somebody's phone" }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(answerRequest).toHaveBeenLastCalledWith("unknown", false);
    const find = canvas.getByRole("switch", {
      name: "Let other devices find this computer",
    });
    await expect(find).toBeChecked();
    canvas.getByRole("button", { name: "Allow Pixel 9" }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(answerRequest).toHaveBeenLastCalledWith("new", true);
    await expect(canvas.queryByText("Requests")).toBeNull();
    await expect(find).not.toBeChecked();
    await expect(
      canvas.getByText(/Turns off by itself once a device connects/),
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Remove Pixel 9" }),
    ).toBeVisible();
  },
};

// Removing asks first.
export const PairedDevices: Story = {
  args: {
    panel: () => (
      <ConnectivityDemo
        initial={{
          ...OFF,
          isEnabled: true,
          lanAddress: "192.168.1.20:41234",
          tailscaleAddress: "100.101.102.103:41234",
          phones: [
            PIXEL,
            { ...PIXEL, id: "old", name: "Old phone", isConnected: false },
          ],
        }}
      />
    ),
  },
  play: async ({ canvas, userEvent }) => {
    await expect(
      canvas.getByText(/also reachable over Tailscale/),
    ).toBeVisible();
    canvas.getByRole("button", { name: "Remove Old phone" }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(removePhone).not.toHaveBeenCalled();
    const confirm = await screen.findByRole("button", { name: "Remove" });
    confirm.focus();
    await userEvent.keyboard("{Enter}");
    await expect(removePhone).toHaveBeenCalledWith("old");
    await waitFor(() => expect(canvas.queryByText("Old phone")).toBeNull());
    await expect(canvas.getByText("Pixel 9")).toBeVisible();
  },
};

// Read & write asks first, and going back to Read doesn't.
export const PhoneAccess: Story = {
  args: {
    panel: () => (
      <ConnectivityDemo
        initial={{
          ...OFF,
          isEnabled: true,
          lanAddress: "192.168.1.20:41234",
          phones: [
            { ...PIXEL, id: "trusted", name: "Tablet", access: "read_write" },
            PIXEL,
          ],
        }}
      />
    ),
  },
  play: async ({ canvas, userEvent }) => {
    changeAccess.mockClear();
    const access = canvas.getByRole("combobox", { name: "Access for Pixel 9" });
    const pick = async (keys: string) => {
      access.focus();
      await userEvent.keyboard("{Enter}");
      await waitFor(() =>
        expect(access).toHaveAttribute("aria-expanded", "true"),
      );
      await userEvent.keyboard(keys);
    };
    const pickReadWrite = () => pick("{ArrowDown}{Enter}");
    const isAnswered = () =>
      waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await expect(access).toHaveTextContent(/^Read$/);
    await expect(
      canvas.getByRole("combobox", { name: "Access for Tablet" }),
    ).toHaveTextContent("Read & write");

    await pickReadWrite();
    const question = await screen.findByText(
      "Give “Pixel 9” read & write access?",
    );
    await waitFor(() => expect(question).toBeVisible());
    await expect(
      screen.getByText(/run terminals and commands on this computer/),
    ).toBeVisible();
    screen.getByRole("button", { name: "Cancel" }).focus();
    await userEvent.keyboard("{Enter}");
    await isAnswered();
    await expect(changeAccess).not.toHaveBeenCalled();
    await expect(access).toHaveTextContent(/^Read$/);

    await pickReadWrite();
    const give = await screen.findByRole("button", { name: "Give access" });
    give.focus();
    await userEvent.keyboard("{Enter}");
    await expect(changeAccess).toHaveBeenLastCalledWith("pixel", "read_write");
    await isAnswered();
    await expect(access).toHaveTextContent("Read & write");

    await pick("{ArrowUp}{Enter}");
    await expect(changeAccess).toHaveBeenLastCalledWith("pixel", "read");
    await expect(screen.queryByRole("alertdialog")).toBeNull();
    await expect(access).toHaveTextContent(/^Read$/);
  },
};

const clearLog = fn();

export const CrashLog: Story = {
  args: {
    panel: () => (
      <CrashLogSettings
        log="2026-12-21 thread 'main' panicked at src/lib.rs:10"
        onRefresh={() => {}}
        onClear={clearLog}
      />
    ),
  },
  play: async ({ canvas, userEvent }) => {
    canvas.getByRole("button", { name: "Clear" }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(clearLog).toHaveBeenCalled();
  },
};

const openExternal = fn();
const HOST = createStaticUiHost({ openExternal });

export const About: Story = {
  args: {
    panel: () => (
      <UiHostProvider host={HOST}>
        <AboutSettings version="0.1.0" commit="abc1234" appId="dev.example" />
      </UiHostProvider>
    ),
  },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText("abc1234")).toBeInTheDocument();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(openExternal).toHaveBeenCalled());
  },
};

// Keeps the list as Rust would: sorted, once each.
function BrowserDemo({ initial }: { initial: string[] }) {
  const [sites, setSites] = useState(initial);
  const [path, setPath] = useState("");
  return (
    <BrowserSettings
      program={
        path === ""
          ? { name: "Brave", path: "/usr/bin/brave" }
          : path === "/opt/chromium/chrome"
            ? { name: "Google Chrome", path }
            : null
      }
      programPath={path}
      onProgramPath={setPath}
      sites={sites}
      onSave={async (next) => {
        const kept = [...new Set(next)].sort();
        setSites(kept);
        return kept;
      }}
      onClearData={async () => {}}
    />
  );
}

// A pasted URL is reduced to its host. The list is one tab stop: Delete
// removes a site and focus moves to the next one, at last to the field.
export const Browser: Story = {
  render: () => <BrowserDemo initial={["docs.example.org"]} />,
  play: async ({ canvas, userEvent }) => {
    const field = canvas.getByLabelText("Add a site");
    await userEvent.click(field);
    await userEvent.keyboard("*.com{Enter}");
    await expect(
      canvas.getAllByText(/^Put a whole site after/)[0],
    ).toBeInTheDocument();
    await userEvent.clear(field);
    await userEvent.keyboard("https://example.com/a?b{Enter}");
    await expect(field).toHaveValue("");
    await expect(canvas.queryByText(/^Put a whole site after/)).toBeNull();
    await userEvent.keyboard("docs.example.org{Enter}");
    await expect(
      canvas.getAllByText("docs.example.org is already on the list.")[0],
    ).toBeInTheDocument();

    const site = (name: string) => canvas.getByRole("option", { name });
    // One button on the row, and the menu for the keyboard and a right-click.
    await userEvent.hover(site("example.com"));
    await expect(canvas.getByLabelText("Remove")).toBeInTheDocument();
    await expect(canvas.queryByLabelText("Site options")).toBeNull();
    await userEvent.unhover(site("example.com"));
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.keyboard("{End}");
    await expect(site("example.com")).toHaveFocus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await screen.findByRole("menuitem", { name: /^Remove/ });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(site("example.com")).toHaveFocus());
    await userEvent.keyboard("{Delete}");
    await waitFor(() => expect(site("docs.example.org")).toHaveFocus());
    await userEvent.keyboard("{Delete}");
    await expect(field).toHaveFocus();
    await expect(canvas.getByText(/^None yet/)).toBeInTheDocument();
  },
};

export const BrowserClearData: Story = {
  render: () => <BrowserDemo initial={[]} />,
  play: async ({ canvas, userEvent }) => {
    canvas.getByRole("button", { name: "Clear browsing data" }).focus();
    await userEvent.keyboard("{Enter}");
    const confirm = await screen.findByRole("button", { name: "Clear" });
    confirm.focus();
    await userEvent.keyboard("{Enter}");
    await expect(
      await canvas.findByText("Browsing data cleared."),
    ).toBeInTheDocument();
  },
};

// What's typed is looked for once the field is done with.
export const BrowserProgram: Story = {
  render: () => <BrowserDemo initial={[]} />,
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText(/^Using Brave/)).toBeInTheDocument();
    const field = canvas.getByLabelText("Browser program");
    await userEvent.click(field);
    await userEvent.keyboard("/opt/chrome");
    await expect(canvas.getByText(/^Using Brave/)).toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText(/no program at this path/)).toBeVisible();
    await userEvent.clear(field);
    await userEvent.keyboard("/opt/chromium/chrome");
    await userEvent.tab();
    await expect(canvas.getByText(/^Using Google Chrome/)).toBeInTheDocument();
  },
};
