import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, waitFor } from "storybook/test";
import { createStaticUiHost, UiHostProvider } from "../host";
import { RunningTree } from "../panels/RunningTree";
import RunningBanner from "./RunningBanner";
import { NOW } from "./storyFixtures";
import ThreadBanners from "./ThreadBanners";

let time = NOW;
const host = createStaticUiHost({ now: () => time });

const meta = {
  title: "Thread/ThreadBanners",
  component: ThreadBanners,
  args: {
    rateLimit: null,
    onArmAutoResume: fn(),
    onAlreadyReset: fn(),
    onDismissRateLimit: fn(),
    helpOpen: false,
    commands: [],
    onCloseHelp: fn(),
  },
  decorators: [
    (Story) => (
      <UiHostProvider host={host}>
        <VStack width={640} gap={2}>
          <Story />
        </VStack>
      </UiHostProvider>
    ),
  ],
} satisfies Meta<typeof ThreadBanners>;

export default meta;
type Story = StoryObj<typeof meta>;

// Errors first, then warnings.
export const Notices: Story = {
  args: {
    notices: {
      errors: [
        { id: "1", message: "Failed to set effort: Unknown effort" },
        {
          id: "2",
          message: "The provider closed the connection.",
          onContinue: fn(),
        },
      ],
      onDismissError: fn(),
      acpRestoreFailed: "Session not found",
      onRetryAcpSession: fn(),
      acpHistoryTruncated: true,
      acpAgentLabel: "Copilot",
    },
    noVisionModel: "llama3.2",
  },
  play: async ({ args, canvas, userEvent }) => {
    const [effort, connection] = args.notices?.errors ?? [];
    await expect(canvas.getByText(effort.message)).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Continue" }));
    await expect(connection.onContinue).toHaveBeenCalled();
    await userEvent.click(
      canvas.getAllByRole("button", { name: "Dismiss" })[0],
    );
    await expect(args.notices?.onDismissError).toHaveBeenCalledWith(effort.id);
    await expect(canvas.getByText(connection.message)).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Start a new agent session" }),
    );
    await expect(args.notices?.onRetryAcpSession).toHaveBeenCalled();
    await expect(canvas.getByText("This model can't see images")).toBeVisible();
  },
};

export const RateLimited: Story = {
  args: {
    rateLimit: {
      message: "You've hit your 5-hour limit.",
      resetsAt: (NOW + 3_600_000) / 1000,
    },
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByText(/You've hit your 5-hour limit\. Resume/),
    ).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Yes, resume automatically" }),
    );
    await expect(args.onArmAutoResume).toHaveBeenCalled();
    await userEvent.click(
      canvas.getByRole("button", { name: "Already reset" }),
    );
    await expect(args.onAlreadyReset).toHaveBeenCalled();
  },
};

// Past its time there's nothing to say early: only "Yes, continue".
export const RateLimitReset: Story = {
  args: {
    rateLimit: { message: "", resetsAt: (NOW - 60_000) / 1000 },
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("button", { name: "Yes, continue" }),
    ).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Already reset" }),
    ).toBeNull();
  },
};

// The countdown reads the host's clock.
export const ResumingAutomatically: Story = {
  args: {
    rateLimit: {
      message: "",
      resetsAt: (NOW + 3_600_000) / 1000,
      isAutoResuming: true,
    },
  },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Already reset" }),
    );
    await expect(args.onAlreadyReset).toHaveBeenCalled();
    time = NOW + 3_540_000;
    await waitFor(
      () => expect(canvas.getByText(/resuming in 1:00/)).toBeVisible(),
      { timeout: 2500 },
    );
    time = NOW;
  },
};

export const Help: Story = {
  args: {
    helpOpen: true,
    commands: [
      { name: "clear", description: "Clear the thread", hint: null },
      { name: "review", description: "Review a pull request", hint: "[pr]" },
    ],
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("!command")).toBeVisible();
    await expect(canvas.getByText("/review")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Close help" }));
    await expect(args.onCloseHelp).toHaveBeenCalled();
  },
};

// Collapsed at first; opening it shows what the app put in it.
export const Running: Story = {
  args: {
    running: (
      <RunningBanner
        threadId="story"
        summary="1 sub-agent and 1 background terminal running"
        isWorking
      >
        {(content) => (
          <VStack
            xstyle={content.xstyle}
            onAnimationEnd={content.onAnimationEnd}
          >
            <Text>Audit the auth flow</Text>
          </VStack>
        )}
      </RunningBanner>
    ),
  },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.queryByText("Audit the auth flow")).toBeNull();
    await userEvent.click(canvas.getByRole("button", { expanded: false }));
    await expect(canvas.getByText("Audit the auth flow")).toBeVisible();
  },
};

const LONG_COMMAND =
  "cd /home/dev/projects/studio && pnpm --filter @studio/web exec playwright test --project=chromium --reporter=line 2>&1 | tail -40";

// Long names are cut at the row's end, its time and buttons still in view,
// for the thread's own terminals and one nested under a sub-agent.
export const RunningLongNames: Story = {
  args: {
    running: (
      <RunningBanner
        threadId="story"
        summary="1 sub-agent and 2 background terminals running"
        isWorking
      >
        {(content) => (
          <RunningTree
            label="Running"
            now={NOW}
            nodes={[
              {
                id: "a1",
                kind: "sub-agent",
                label: `Review the sign-in flow. ${LONG_COMMAND}`,
                status: "running",
                startedAt: NOW - 180_000,
                onOpen: fn(),
                onStop: fn(),
                children: [
                  {
                    id: "c1",
                    kind: "command",
                    label: LONG_COMMAND,
                    status: "running",
                    startedAt: NOW - 60_000,
                    onOpen: fn(),
                    onStop: fn(),
                  },
                ],
              },
              {
                id: "c2",
                kind: "command",
                label: LONG_COMMAND,
                status: "running",
                startedAt: NOW - 90_000,
                onOpen: fn(),
                onStop: fn(),
              },
            ]}
            xstyle={content.xstyle}
            onAnimationEnd={content.onAnimationEnd}
          />
        )}
      </RunningBanner>
    ),
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { expanded: false }));
    await expect(canvas.getAllByRole("treeitem")).toHaveLength(3);
  },
};
