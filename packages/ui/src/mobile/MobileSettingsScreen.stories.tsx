import type { AgentQuota } from "@ai-leash/core/types";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, within } from "storybook/test";
import type { MobileComputer } from "./computers";
import {
  MobileSettingsScreen,
  type MobileSettingsScreenProps,
} from "./MobileSettingsScreen";
import {
  attic as atticServer,
  phone,
  quotas,
  rowOf,
  laptop as studioLaptop,
  useSheets,
} from "./storyFixtures";

const laptop: MobileComputer = {
  ...studioLaptop,
  connection: { ...studioLaptop.connection, isEncrypted: true },
  access: "read_write",
};
const attic: MobileComputer = {
  ...atticServer,
  connection: { ...atticServer.connection, phase: "connected" },
  access: "read",
};

const READ_ONLY =
  "This phone can only read. Give it Read & write on attic-server, in Settings > Connectivity.";

const copilot: AgentQuota = {
  ...quotas[1],
  agent: { id: "copilot", name: "Copilot" },
};

const everything = {
  finished: true,
  failed: true,
  usageLimit: true,
  prompts: true,
};

const meta = {
  title: "Mobile/MobileSettingsScreen",
  component: MobileSettingsScreen,
  args: {
    computers: [laptop, attic],
    computer: laptop,
    onShowComputer: fn(),
    onAddComputer: fn(),
    onRemove: fn(),
    sends: everything,
    onOpenPage: fn(),
    quotas,
    limitAgents: null,
    onLimitAgentsChange: fn(),
    isTakeoverPaused: false,
    onTakeoverPausedChange: fn(),
    onTakeoverChange: fn(),
    preferences: {
      showNewThreadHints: true,
      composerMaxRows: 6,
      showUsageInSidebar: true,
      boardSort: "created-desc",
      projectOpens: "board",
    },
    onPreferencesChange: fn(),
    sheet: null,
    onSheetChange: fn(),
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

/** As the app has it: each computer with what's its own, and Home's left alone. */
function WithComputers(props: MobileSettingsScreenProps) {
  const [computers, setComputers] = useState(props.computers);
  const [shownId, setShownId] = useState(props.computer.id);
  const [sheet, onSheetChange] = useSheets(props.sheet, props.onSheetChange);
  const shown = computers.find((c) => c.id === shownId) ?? computers[0];
  const isAttic = shown.id === attic.id;
  return (
    <MobileSettingsScreen
      {...props}
      computers={computers}
      computer={shown}
      cannotWrite={isAttic ? READ_ONLY : undefined}
      quotas={isAttic ? [copilot] : quotas}
      sends={isAttic ? { ...everything, finished: false } : everything}
      sheet={sheet}
      onSheetChange={onSheetChange}
      onShowComputer={(id) => {
        props.onShowComputer(id);
        setShownId(id);
        onSheetChange(null);
      }}
      onRemove={(id) => {
        props.onRemove(id);
        setComputers((all) => all.filter((c) => c.id !== id));
      }}
    />
  );
}

const card = (name: RegExp) => screen.findByRole("button", { name });
const sheetNamed = async (name: string) =>
  within(await screen.findByRole("dialog", { name }));

// Another computer's settings are looked at without Home showing that one.
export const AnotherComputer: Story = {
  render: (args) => <WithComputers {...args} />,
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(args.onBack).toHaveBeenCalled();
    await userEvent.tab();
    await expect(
      await card(
        /^Computer: studio-laptop, Read & write, Connected · encrypted$/,
      ),
    ).toHaveFocus();
    await expect(
      canvas.getByText(/^Needs you, finished, failed/),
    ).toBeVisible();
    await userEvent.keyboard("{Enter}");

    const sheet = await sheetNamed("Computer");
    await expect(rowOf(sheet, "studio-laptop")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    rowOf(sheet, "studio-laptop").focus();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(args.onShowComputer).toHaveBeenCalledWith("attic");
    // Home's is still the other.
    await card(/^Computer: attic-server, Read, Connected$/);
    await expect(canvas.getByText(READ_ONLY)).toBeVisible();
    await expect(
      canvas.getByText(
        "Needs you, failed, usage limit. Chosen on attic-server, in Settings > Connectivity.",
      ),
    ).toBeVisible();
    const its = within(canvas.getByRole("group", { name: "On attic-server" }));
    const killer = its.getByRole("switch", { name: /^Distraction killer/ });
    await expect(killer).not.toBeChecked();
    await userEvent.click(killer);
    await expect(args.onTakeoverChange).toHaveBeenCalledWith("attic", true);
  },
};

// The computer's own settings, under the desktop's group names.
export const ComputerPages: Story = {
  play: async ({ args, canvas, userEvent }) => {
    for (const [name, page] of [
      ["Agents", "agents"],
      ["Threads", "thread"],
      ["External editor", "editor"],
      ["Files", "files"],
    ] as const) {
      await userEvent.click(rowOf(canvas, name));
      await expect(args.onOpenPage).toHaveBeenLastCalledWith(page);
    }
  },
};

// Its app has no way yet to list or check its agents.
export const AgentsFromAnOlderComputer: Story = {
  args: {
    agentsUnavailable:
      "Update AI Leash on studio-laptop to see its agents from here.",
  },
  play: async ({ canvas }) => {
    await expect(rowOf(canvas, "Agents")).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await expect(rowOf(canvas, "Files")).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  },
};

// It asks first. The one that was shown gives way to Home's.
export const RemoveComputer: Story = {
  render: (args) => <WithComputers {...args} />,
  args: { sheet: "computer" },
  play: async ({ args, userEvent }) => {
    const sheet = await sheetNamed("Computer");
    await userEvent.click(rowOf(sheet, "attic-server"));
    await userEvent.click(await card(/^Computer: attic-server/));
    const bin = sheet.getByRole("button", { name: "Remove attic-server" });
    await userEvent.click(bin);
    await expect(args.onRemove).not.toHaveBeenCalled();
    const ask = within(await screen.findByRole("alertdialog"));
    await expect(ask.getByText("Remove “attic-server”?")).toBeVisible();
    await userEvent.click(ask.getByRole("button", { name: "Cancel" }));
    await expect(args.onRemove).not.toHaveBeenCalled();

    await userEvent.click(bin);
    const confirm = await screen.findByRole("button", { name: "Remove" });
    confirm.focus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onRemove).toHaveBeenCalledWith("attic");
    // The bin isn't its row's tap, too.
    await expect(args.onShowComputer).toHaveBeenCalledTimes(1);
    await expect(
      sheet.queryByRole("button", { name: "Remove attic-server" }),
    ).toBeNull();
    await expect(rowOf(sheet, "studio-laptop")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await userEvent.click(rowOf(sheet, "Add a computer"));
    await expect(args.onAddComputer).toHaveBeenCalled();
  },
};

// What it isn't known of, such as after the app was restarted, isn't told.
export const NotHeardFrom: Story = {
  args: {
    computer: {
      ...attic,
      connection: { ...attic.connection, phase: "offline" },
      access: undefined,
    },
    sends: null,
    quotas: [],
  },
  play: async ({ canvas }) => {
    await card(/^Computer: attic-server, Offline$/);
    await expect(canvas.queryByText("What it sends here")).toBeNull();
    await expect(
      canvas.getByText(
        "The agents are listed while attic-server is connected.",
      ),
    ).toBeVisible();
  },
};

export const SendsNothing: Story = {
  args: {
    sends: {
      finished: false,
      failed: false,
      usageLimit: false,
      prompts: false,
    },
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(/^Only how its threads are\. Chosen on/),
    ).toBeVisible();
  },
};

// The computer keeps what it was set to.
export const Paused: Story = {
  args: { isTakeoverPaused: true },
  play: async ({ args, canvas, userEvent }) => {
    const [its, all] = canvas.getAllByRole("switch", {
      name: /^Distraction killer/,
    });
    await expect(its).toBeChecked();
    await expect(all).not.toBeChecked();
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
    await userEvent.click(canvas.getByRole("switch", { name: /^Show hints/ }));
    await expect(args.onPreferencesChange).toHaveBeenCalledWith({
      showNewThreadHints: false,
    });
    await userEvent.click(
      canvas.getByRole("switch", { name: /^Limits on Home/ }),
    );
    await expect(args.onPreferencesChange).toHaveBeenLastCalledWith({
      showUsageInSidebar: false,
    });
    await userEvent.click(
      canvas.getByRole("option", { name: "Max message box height 6 lines" }),
    );
    await expect(args.onSheetChange).toHaveBeenCalledWith("lines");
  },
};

const agentsOnHome = async () =>
  within(
    await screen.findByRole("group", { name: "Agents with limits on Home" }),
  );

// Two at most, as at the foot of the desktop's nav panel: the first two until
// some are picked.
export const LimitsOnHome: Story = {
  args: { quotas: [...quotas, copilot] },
  play: async ({ args, userEvent }) => {
    const group = await agentsOnHome();
    const [claude, codex, third] = group.getAllByRole("switch");
    await expect(claude).toBeChecked();
    await expect(codex).toBeChecked();
    await expect(third).toHaveAttribute("aria-disabled", "true");
    await expect(group.getByText(/turn one off first/)).toBeVisible();
    await userEvent.click(claude);
    await expect(args.onLimitAgentsChange).toHaveBeenLastCalledWith(["codex"]);
  },
};

// The agents are those of the computer that's shown.
export const LimitsOfAnotherComputer: Story = {
  render: (args) => <WithComputers {...args} />,
  args: { sheet: "computer" },
  play: async ({ userEvent }) => {
    const names = async () =>
      (await agentsOnHome())
        .getAllByRole("switch")
        .map((agent) => (agent as HTMLInputElement).labels?.[0]?.textContent);
    await expect(await names()).toEqual(["Claude Code", "Codex"]);
    await userEvent.click(rowOf(await sheetNamed("Computer"), "attic-server"));
    await card(/^Computer: attic-server/);
    await expect(await names()).toEqual(["Copilot"]);
  },
};

// One that hasn't reported lately stays picked.
export const LimitsOfAQuietAgent: Story = {
  args: { limitAgents: ["gemini"] },
  play: async ({ args, userEvent }) => {
    const [claude] = (await agentsOnHome()).getAllByRole("switch");
    await expect(claude).not.toBeChecked();
    await userEvent.click(claude);
    await expect(args.onLimitAgentsChange).toHaveBeenLastCalledWith([
      "claude",
      "gemini",
    ]);
  },
};

export const LimitsOffHome: Story = {
  args: {
    preferences: { ...meta.args.preferences, showUsageInSidebar: false },
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.queryByRole("switch", { name: /^Claude Code/ }),
    ).toBeNull();
    await expect(canvas.queryByText(/An agent is listed once/)).toBeNull();
  },
};

export const MessageBoxHeight: Story = {
  args: { sheet: "lines" },
  play: async ({ args, userEvent }) => {
    await expect(
      await screen.findByRole("option", { name: "6 lines (default)" }),
    ).toHaveAttribute("aria-selected", "true");
    await userEvent.click(screen.getByRole("option", { name: "8 lines" }));
    await expect(args.onPreferencesChange).toHaveBeenCalledWith({
      composerMaxRows: 8,
    });
    await expect(args.onSheetChange).toHaveBeenCalledWith(null);
  },
};

// Folded, only what's missing.
export const Access: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByText("What Android allows · 1 not allowed"),
    ).toBeVisible();
    await expect(canvas.queryByText("Local network")).toBeNull();
    await userEvent.click(
      canvas.getByRole("button", { name: "Allow while the phone sleeps" }),
    );
    await expect(args.onAllow).toHaveBeenCalledWith("background");

    await userEvent.click(canvas.getByRole("button", { name: "Show all" }));
    for (const name of [
      "Notifications",
      "Draw over other apps",
      "Local network",
      "While the phone sleeps",
    ]) {
      await expect(canvas.getByText(name)).toBeVisible();
    }
    await expect(canvas.getAllByLabelText("Allowed")).toHaveLength(3);
    await userEvent.click(canvas.getByRole("button", { name: "Show less" }));
    await expect(canvas.queryByText("Local network")).toBeNull();
  },
};

export const AllAllowed: Story = {
  args: { access: { ...meta.args.access, background: true } },
  play: async ({ canvas, userEvent }) => {
    // Nothing under it until it's asked for.
    await expect(
      canvas.getByText("What Android allows · All allowed"),
    ).toBeVisible();
    await expect(canvas.queryByText("Notifications")).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "Show all" }));
    await expect(canvas.getAllByLabelText("Allowed")).toHaveLength(4);
  },
};

// Not known yet whether there's a newer one.
export const Build: Story = {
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

// The distraction killer's dialog goes through both of Android's pages.
export const TakeoverNotAllowed: Story = {
  args: {
    access: { ...meta.args.access, background: true, overOtherApps: false },
  },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Allow draw over other apps" }),
    );
    await expect(args.onTakeoverPausedChange).toHaveBeenCalledWith(false);
    await expect(args.onAllow).not.toHaveBeenCalled();
  },
};

// Allowing it mustn't end the pause.
export const TakeoverNotAllowedWhilePaused: Story = {
  args: {
    isTakeoverPaused: true,
    access: { ...meta.args.access, background: true, lockScreen: false },
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByText(/Full-screen notifications are still missing\.$/),
    ).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Allow draw over other apps" }),
    );
    await expect(args.onAllow).toHaveBeenCalledWith("lockScreen");
    await expect(args.onTakeoverPausedChange).not.toHaveBeenCalled();
  },
};

export const InTheDemo: Story = {
  args: { onDemoEvent: fn(), demoDelaySeconds: 8 },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("option", { name: "Ask for permission" }),
    );
    await expect(args.onDemoEvent).toHaveBeenCalledWith("permission");
  },
};

export const ProjectOpensSheet: Story = {
  args: { sheet: "project-opens" },
  play: async ({ args, userEvent }) => {
    const sheet = await sheetNamed("Tapping a project opens");
    await expect(rowOf(sheet, "Board")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    rowOf(sheet, "Board").focus();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(args.onPreferencesChange).toHaveBeenCalledWith({
      projectOpens: "thread",
    });
    await expect(args.onSheetChange).toHaveBeenCalledWith(null);
  },
};

export const BoardSortSheet: Story = {
  args: { sheet: "board-sort" },
  play: async ({ args, userEvent }) => {
    const sheet = await sheetNamed("Default board sort");
    await expect(rowOf(sheet, "Newest first (default)")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await userEvent.click(rowOf(sheet, "Manual order"));
    await expect(args.onPreferencesChange).toHaveBeenCalledWith({
      boardSort: "manual",
    });
  },
};
