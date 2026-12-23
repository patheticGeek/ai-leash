import type { RemotePrompt, RemoteThread } from "@ai-leash/core/remote";
import { VStack } from "@astryxdesign/core/Stack";
import type { Decorator } from "@storybook/react-vite";
import { createStaticUiHost, UiHostProvider } from "../host";
import type { MobileComputer, MobileConnection } from "./computers";

const NOW = Date.UTC(2026, 0, 12, 15, 30);
const NOW_SECONDS = NOW / 1000;
const host = createStaticUiHost({ now: () => NOW });

/** A phone's screen, and a clock that stands still. */
export const phone: Decorator = (Story) => (
  <UiHostProvider host={host}>
    <VStack width={390} height={780}>
      <Story />
    </VStack>
  </UiHostProvider>
);

export const connection: MobileConnection = {
  phase: "connected",
  hostName: "studio-laptop",
};

export const laptop: MobileComputer = {
  id: "laptop",
  connection,
  waiting: 1,
  isTakeoverOn: true,
};

export const attic: MobileComputer = {
  id: "attic",
  connection: { phase: "retrying", hostName: "attic-server" },
  waiting: 2,
  isTakeoverOn: false,
};

export const threads: RemoteThread[] = [
  {
    id: "tests",
    title: "Fix the flaky upload test",
    projectName: "studio",
    taskNumber: null,
    state: "finished",
    runningSince: null,
    lastReplyAt: NOW_SECONDS - 7200,
  },
  {
    id: "search",
    title: "Add search to the gallery",
    projectName: "studio",
    taskNumber: null,
    state: "running",
    runningSince: NOW_SECONDS - 95,
    lastReplyAt: null,
  },
  {
    id: "checkout",
    title: "Speed up the checkout page",
    projectName: "studio",
    taskNumber: 12,
    state: "running",
    runningSince: NOW_SECONDS - 300,
    lastReplyAt: NOW_SECONDS - 600,
  },
];

export const permission: RemotePrompt = {
  kind: "permission",
  request: {
    id: "permission",
    threadId: "sub-agent",
    ownerThreadId: "checkout",
    kind: "shell",
    title: "Run shell command",
    detail: "pnpm add sharp && pnpm build",
    reason: "The product images are resized on every request.",
  },
};

export const question: RemotePrompt = {
  kind: "question",
  request: {
    id: "question",
    threadId: "search",
    message: "Where should search results open?",
    schema: {
      type: "object",
      properties: {
        place: {
          type: "string",
          title: "Results",
          oneOf: [
            { const: "page", title: "A page of their own" },
            { const: "overlay", title: "Over the gallery" },
          ],
        },
      },
      required: ["place"],
    },
  },
};
