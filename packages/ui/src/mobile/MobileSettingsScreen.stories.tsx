import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen, within } from "storybook/test";
import { MobileSettingsScreen } from "./MobileSettingsScreen";
import { attic, laptop, phone, quotas } from "./storyFixtures";

const meta = {
  title: "Mobile/MobileSettingsScreen",
  component: MobileSettingsScreen,
  args: {
    computers: [laptop, attic],
    currentId: laptop.id,
    isTakeoverPaused: false,
    onTakeoverPausedChange: fn(),
    onTakeoverChange: fn(),
    onRemove: fn(),
    preferences: {
      showNewThreadHints: true,
      composerMaxRows: 6,
      showUsageInSidebar: true,
      sidebarUsageAgents: null,
    },
    quotas,
    onPreferencesChange: fn(),
    areLinesOpen: false,
    onLinesOpenChange: fn(),
    access: {
      notifications: true,
      localNetwork: true,
      lockScreen: true,
      overOtherApps: true,
      background: false,
    },
    onAllow: fn(),
    onBack: fn(),
    version: "0.2.57",
    commit: "441c270",
    appId: "dev.patheticgeek.aileash",
    onDownloadLatest: fn(),
  },
  decorators: [phone],
} satisfies Meta<typeof MobileSettingsScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

// Each computer has its own say in the distraction killer, and is asked about
// before it's removed.
export const Computers: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByText("Connected · Showing its threads"),
    ).toBeVisible();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(args.onBack).toHaveBeenCalled();
    await userEvent.tab();
    await userEvent.keyboard(" ");
    await expect(args.onTakeoverPausedChange).toHaveBeenCalledWith(true);
    await userEvent.tab();
    await userEvent.tab();
    const [, first, second] = canvas.getAllByRole("switch", {
      name: /^Distraction killer/,
    });
    await expect(first).toHaveFocus();
    await expect(first).toBeChecked();
    await expect(second).not.toBeChecked();
    await userEvent.keyboard(" ");
    await expect(args.onTakeoverChange).toHaveBeenCalledWith("laptop", false);
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(args.onRemove).not.toHaveBeenCalled();
    const confirm = await screen.findByRole("button", { name: "Remove" });
    confirm.focus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onRemove).toHaveBeenCalledWith("attic");
  },
};

// The computers keep what they were set to.
export const Paused: Story = {
  args: { isTakeoverPaused: true },
  play: async ({ args, canvas, userEvent }) => {
    const [all, first, second] = canvas.getAllByRole("switch", {
      name: /^Distraction killer/,
    });
    await expect(all).not.toBeChecked();
    await expect(first).toBeChecked();
    await expect(second).not.toBeChecked();
    await expect(
      canvas.getByText("Paused, with every other computer's."),
    ).toBeVisible();
    all.focus();
    await userEvent.keyboard(" ");
    await expect(args.onTakeoverPausedChange).toHaveBeenCalledWith(false);
  },
};

// The phone's own, whichever computer it shows.
export const Preferences: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("switch", { name: /^New-thread hints/ }),
    );
    await expect(args.onPreferencesChange).toHaveBeenCalledWith({
      showNewThreadHints: false,
    });
    await userEvent.click(
      canvas.getByRole("option", { name: "Max message box height 6 lines" }),
    );
    await expect(args.onLinesOpenChange).toHaveBeenCalledWith(true);
  },
};

const three = [
  ...quotas,
  { ...quotas[1], agentId: "copilot", agentLabel: "Copilot" },
];
const HOME = { ...meta.args.preferences, sidebarUsageAgents: ["copilot"] };

// Two at most, as at the foot of the desktop's nav panel: the first two until
// some are picked.
export const LimitsOnHome: Story = {
  args: { quotas: three },
  play: async ({ args, canvas, userEvent }) => {
    const group = within(canvas.getByRole("group", { name: "Limits on Home" }));
    const [all, claude, codex, copilot] = group.getAllByRole("switch");
    await expect(all).toBeChecked();
    await expect(claude).toBeChecked();
    await expect(codex).toBeChecked();
    await expect(copilot).toHaveAttribute("aria-disabled", "true");
    await expect(group.getByText(/turn one off first/)).toBeVisible();
    await userEvent.click(claude);
    await expect(args.onPreferencesChange).toHaveBeenLastCalledWith({
      sidebarUsageAgents: ["codex"],
    });
    await userEvent.click(all);
    await expect(args.onPreferencesChange).toHaveBeenLastCalledWith({
      showUsageInSidebar: false,
    });
  },
};

// One that only another computer has stays picked.
export const LimitsPickedElsewhere: Story = {
  args: { preferences: HOME },
  play: async ({ args, canvas, userEvent }) => {
    const claude = canvas.getByRole("switch", { name: /^Claude Code limits/ });
    await expect(claude).not.toBeChecked();
    await userEvent.click(claude);
    await expect(args.onPreferencesChange).toHaveBeenLastCalledWith({
      sidebarUsageAgents: ["claude", "copilot"],
    });
  },
};

export const LimitsOffHome: Story = {
  args: { preferences: { ...HOME, showUsageInSidebar: false } },
  play: async ({ canvas }) => {
    await expect(
      canvas.queryByRole("switch", { name: /^Claude Code limits/ }),
    ).toBeNull();
  },
};

export const MessageBoxHeight: Story = {
  args: { areLinesOpen: true },
  play: async ({ args, userEvent }) => {
    await expect(
      await screen.findByRole("option", { name: "6 lines (default)" }),
    ).toHaveAttribute("aria-selected", "true");
    await userEvent.click(screen.getByRole("option", { name: "8 lines" }));
    await expect(args.onPreferencesChange).toHaveBeenCalledWith({
      composerMaxRows: 8,
    });
    await expect(args.onLinesOpenChange).toHaveBeenCalledWith(false);
  },
};

export const Access: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Allow while the phone sleeps" }),
    );
    await expect(args.onAllow).toHaveBeenCalledWith("background");
  },
};

// Not known yet whether there's a newer one.
export const About: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByText("0.2.57")).toBeVisible();
    await expect(canvas.getByText("441c270")).toBeVisible();
    await expect(canvas.getByText("dev.patheticgeek.aileash")).toBeVisible();
    await expect(
      canvas.getByText("github.com/patheticGeek/ai-leash"),
    ).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Download latest" }),
    ).toBeNull();
    await expect(canvas.queryByText("Latest")).toBeNull();
  },
};

export const UpdateAvailable: Story = {
  args: { newerVersion: "0.2.61" },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("0.2.61")).toBeVisible();
    await expect(canvas.queryByText("Latest")).toBeNull();
    await userEvent.click(
      canvas.getByRole("button", { name: "Download latest" }),
    );
    await expect(args.onDownloadLatest).toHaveBeenCalled();
  },
};

export const Latest: Story = {
  args: { isLatest: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Latest")).toBeVisible();
  },
};

// On since before Android was asked, or Android took it back.
export const Limited: Story = {
  args: {
    access: { ...meta.args.access, overOtherApps: false },
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByText("Android limits the distraction killer"),
    ).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Allow" }));
    await expect(args.onTakeoverPausedChange).toHaveBeenCalledWith(false);
  },
};

// What only the takeover needs doesn't matter while it's off everywhere.
export const InTheDemo: Story = {
  args: {
    computers: [attic],
    access: { ...meta.args.access, overOtherApps: false },
    currentId: attic.id,
    onDemoEvent: fn(),
    demoDelaySeconds: 8,
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.queryByText(/Android limits/)).toBeNull();
    await userEvent.click(
      canvas.getByRole("option", { name: "Ask for permission" }),
    );
    await expect(args.onDemoEvent).toHaveBeenCalledWith("permission");
  },
};
