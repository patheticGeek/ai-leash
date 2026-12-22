import type { Preferences } from "@ai-leash/core/types";
import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactNode, useState } from "react";
import { expect, fn, waitFor } from "storybook/test";
import { createStaticUiHost, UiHostProvider } from "../host";
import { AboutSettings } from "./AboutSettings";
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
