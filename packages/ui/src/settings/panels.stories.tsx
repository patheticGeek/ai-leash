import type { Preferences, RemoteStatus } from "@ai-leash/core/types";
import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactNode, useState } from "react";
import { expect, fn, screen, waitFor } from "storybook/test";
import { createStaticUiHost, UiHostProvider } from "../host";
import { AboutSettings } from "./AboutSettings";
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
  sidebarLayout: "project",
  sidebarTaskThreads: "all",
  notificationsEnabled: false,
  notifyOnComplete: true,
  notifyOnAsk: true,
  notifyOnPermission: true,
  notifyOnError: true,
  notificationSound: true,
  notifyAttention: true,
  debugModeEnabled: false,
  debugShowIds: false,
  ideCommand: "",
  terminalScrollbackLines: 5000,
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
    const trigger = () =>
      canvas.getByRole("switch", { name: "When a turn finishes" });
    await expect(trigger()).toHaveAttribute("aria-disabled", "true");
    canvas.getByRole("switch", { name: "Show notifications" }).focus();
    await userEvent.keyboard(" ");
    await expect(trigger()).not.toHaveAttribute("aria-disabled", "true");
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

export const Editor: Story = {
  args: { panel: (props) => <EditorSettings {...props} /> },
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard("zed -n");
    await expect(canvas.getByLabelText("Editor command")).toHaveValue("zed -n");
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

// Saves when the field loses focus; a rejected pattern is said under it.
export const Files: Story = {
  args: {
    panel: () => (
      <FilesSettings watcherExclude={["dist/**"]} onSave={saveExclude} />
    ),
  },
  play: async ({ canvas, userEvent }) => {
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

const OFF: RemoteStatus = {
  enabled: false,
  deviceName: "",
  hostname: "studio-laptop",
  lanAddress: null,
  tailscaleAddress: null,
  error: null,
  pairingCode: null,
  isPairingBlocked: false,
  phones: [],
};

const renameDevice = fn();
const revokePhone = fn();

// Stands in for the server: on, it has an address and hands out codes.
function ConnectivityDemo({ initial }: { initial: RemoteStatus }) {
  const [status, setStatus] = useState(initial);
  const set = (patch: Partial<RemoteStatus>) =>
    setStatus((s) => ({ ...s, ...patch }));
  return (
    <ConnectivitySettings
      status={status}
      onEnabledChange={(enabled) =>
        set({ enabled, lanAddress: enabled ? "192.168.1.20:41234" : null })
      }
      onDeviceNameChange={(deviceName) => {
        renameDevice(deviceName);
        set({ deviceName });
      }}
      onStartPairing={() => set({ pairingCode: "482913" })}
      onCancelPairing={() => set({ pairingCode: null })}
      onRevoke={(id) => {
        revokePhone(id);
        set({ phones: status.phones.filter((phone) => phone.id !== id) });
      }}
    />
  );
}

// The name is saved when the field loses focus; a code needs the switch on.
export const Connectivity: Story = {
  args: { panel: () => <ConnectivityDemo initial={OFF} /> },
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await expect(canvas.getByLabelText("Device name")).toHaveFocus();
    await userEvent.keyboard("Desk");
    await expect(renameDevice).not.toHaveBeenCalled();
    await expect(canvas.getByText("None yet")).toBeVisible();
    const showCode = () => canvas.getByRole("button", { name: "Show code" });
    await expect(showCode()).toHaveAttribute("aria-disabled", "true");
    await userEvent.tab();
    await expect(renameDevice).toHaveBeenCalledWith("Desk");
    await userEvent.keyboard(" ");
    await expect(
      canvas.getByText(/Listening on 192\.168\.1\.20:41234/),
    ).toBeVisible();
    showCode().focus();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("482913")).toBeVisible();
    canvas.getByRole("button", { name: "Cancel" }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.queryByText("482913")).toBeNull();
  },
};

// Revoking asks first.
export const PairedPhones: Story = {
  args: {
    panel: () => (
      <ConnectivityDemo
        initial={{
          ...OFF,
          enabled: true,
          lanAddress: "192.168.1.20:41234",
          tailscaleAddress: "100.101.102.103:41234",
          phones: [
            {
              id: "pixel",
              name: "Pixel 9",
              isConnected: true,
              lastSeenAt: Date.UTC(2026, 11, 20) / 1000,
            },
            {
              id: "old",
              name: "Old phone",
              isConnected: false,
              lastSeenAt: Date.UTC(2026, 10, 2) / 1000,
            },
          ],
        }}
      />
    ),
  },
  play: async ({ canvas, userEvent }) => {
    await expect(
      canvas.getByText(/also reachable over Tailscale/),
    ).toBeVisible();
    const revoke = canvas.getByRole("button", { name: "Revoke Old phone" });
    revoke.focus();
    await userEvent.keyboard("{Enter}");
    await expect(revokePhone).not.toHaveBeenCalled();
    const confirm = await screen.findByRole("button", { name: "Revoke" });
    confirm.focus();
    await userEvent.keyboard("{Enter}");
    await expect(revokePhone).toHaveBeenCalledWith("old");
    await waitFor(() => expect(canvas.queryByText("Old phone")).toBeNull());
    await expect(canvas.getByText("Pixel 9")).toBeVisible();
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
