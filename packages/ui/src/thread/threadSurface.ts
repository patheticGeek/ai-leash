import { type InlineTabMention, threadIdsForHandle } from "@ai-leash/core/text";
import type { Attachment, SubAgent, TurnReport } from "@ai-leash/core/types";
import type { SubAgentJob } from "@ai-leash/core/workspace";
import {
  type ComponentType,
  createContext,
  createElement,
  Fragment,
  type ReactNode,
} from "react";
import type { LoadImage } from "./AttachmentChips";

// What a transcript's rows need from the app around them besides the entries
// themselves: how the other threads they name are called, what this thread
// started, and what opening any of it does. Plain data and callbacks, passed
// to `ThreadTranscript` as `surface`; it differs per transcript (which
// checkout, which thread), so it isn't the `UiHost`'s. Everything is
// optional in effect: with `NO_SURFACE` (the default) links are plain text
// and the Preview / Open buttons aren't there.

export interface ThreadSource {
  /** The thread's name: "Project thread", its title, a
   * side thread's tab title, a sub-agent's description; "deleted thread" once
   * it's gone, "another thread" when it can't be named. */
  label: string;
  /** For a sub-agent, the thread that spawned it, named the same way. */
  subAgentOf?: string;
  /** Its project's name (or "No project"), only when it isn't the
   * transcript's own project. */
  project?: string;
  /** `loading` until the app knows its threads. */
  status: "found" | "deleted" | "loading";
}

/** The thread's name with its project, when that's another one:
 * "Fix login · other-project". */
export function threadSourceText({ label, project }: ThreadSource): string {
  return project ? `${label} · ${project}` : label;
}

/** How a transcript points at another thread: its full id, the handle an
 * agent wrote (`@thread:<handle>`), or a `send_message`'s `to` ("project",
 * "Task 12"). */
export type ThreadTarget =
  | { kind: "id"; id: string }
  | { kind: "handle"; handle: string }
  | { kind: "recipient"; to: string };

export interface ResolvedThread {
  id: string;
  source: ThreadSource;
}

export interface ResolveThreadProps {
  target: ThreadTarget;
  /** Draws the thread, or null: a handle or recipient that names no one
   * thread (or isn't looked up yet). An `id` always resolves, to a source
   * that says when it's gone. */
  children: (thread: ResolvedThread | null) => ReactNode;
}

/** A terminal, Browser tab or task a message names, as it is now. */
export interface FoundTab {
  /** It's been closed or deleted. Not one the app just can't say of (yet, or
   * ever). */
  isGone: boolean;
  /** Shows its tab, or the task; without it the chip only names it. */
  onOpen?: () => void;
}

export interface ResolveTabMentionProps {
  mention: InlineTabMention;
  children: (found: FoundTab) => ReactNode;
}

export interface SurfaceSubAgent
  extends Pick<SubAgent, "id" | "description">,
    Pick<SubAgentJob, "status"> {
  /** The model it runs on, for its lines in the transcript. Left out where
   * they don't say it: the desktop has it in its Sub-agents tab, in view beside
   * the thread. */
  shownModel?: string;
}

export interface ThreadSurface {
  /** Looks a thread up and hands it to its children to draw. A component, so
   * an app can look each one up with its own data hooks, only for the rows
   * on screen; it renders nothing of its own. `staticThreads` makes one from
   * a list. */
  ResolveThread: ComponentType<ResolveThreadProps>;
  onOpenThread?: (id: string) => void;
  /** Looks up a terminal, Browser tab or task a message names, as
   * `ResolveThread` does a thread, so its chip can open it. Without it, those chips only name
   * them. */
  ResolveTabMention?: ComponentType<ResolveTabMentionProps>;
  /** The sub-agents this thread started. */
  subAgents: readonly SurfaceSubAgent[];
  onOpenSubAgent?: (id: string, description: string) => void;
  /** The folder `@path` mentions are relative to; they open through the
   * host's `openPath`. "" where nobody knows it, on the phone: they open by
   * their paths from there on. Null: they're just shown. */
  checkoutPath: string | null;
  /** Opens a tool call's `.html` file in a preview. */
  onPreviewFile?: (path: string) => void;
  /** The text of the proposal the plan view shows now: only its row offers
   * Open. */
  currentPlanText: string | null;
  onOpenPlan?: () => void;
  /** Opens what there is to know of a reply and to do with it. With it a
   * reply's footer is a phone's: the time, the model, Copy, and this. */
  onOpenReply?: (reply: ReplyDetails) => void;
  /** The Browser tab this thread's agent uses, while it does. */
  browser?: {
    onShow: () => void;
    /** The user has the page, and the agent's calls wait for it. */
    isTaken: boolean;
  };
  /** Opens an attached file, or shows it in its folder (`isReveal`). */
  onOpenAttachment?: (id: string, isReveal: boolean) => void;
  /** Gets an attached image that isn't a file of this computer's (the phone).
   * Without it, and with no `assetUrl`, images are only named. */
  loadImage?: LoadImage;
  /** Shows a message's images in a viewer of the app's screen
   * (`AttachmentViewer`), rather than one of the message's own. */
  onViewImages?: (images: Attachment[], index: number) => void;
}

/** A reply that closes a turn, as its footer has it. */
export interface ReplyDetails {
  text: string;
  /** Epoch ms. */
  time: number;
  /** In full: with who served it and its effort. */
  model?: string;
  /** In seconds. */
  workedFor?: number;
  /** What the turn reported: its cost, permission denials, compactions. */
  report?: TurnReport;
  /** It's the last one, and can be asked for anew. */
  canRetry: boolean;
}

/** One thread for `staticThreads`. */
export interface StaticThread extends Omit<ThreadSource, "status"> {
  id: string;
  /** The `send_message` `to` that names it, lower case: "project",
   * "task 12". */
  recipient?: string;
}

function findIn(
  threads: readonly StaticThread[],
  target: ThreadTarget,
): StaticThread | undefined {
  switch (target.kind) {
    case "id":
      return threads.find((t) => t.id === target.id);
    case "handle": {
      const ids = threadIdsForHandle(
        target.handle,
        threads.map((t) => t.id),
      );
      return ids.length === 1
        ? threads.find((t) => t.id === ids[0])
        : undefined;
    }
    case "recipient":
      return threads.find(
        (t) => t.recipient === target.to.trim().toLowerCase(),
      );
  }
}

/** What a `ResolveThread` draws for `target`, out of a list. */
export function resolveFrom(
  threads: readonly StaticThread[],
  target: ThreadTarget,
): ResolvedThread | null {
  const thread = findIn(threads, target);
  if (thread) return { id: thread.id, source: { ...thread, status: "found" } };
  if (target.kind !== "id") return null;
  const source = { label: "another thread", status: "deleted" } as const;
  return { id: target.id, source };
}

/** A `ResolveThread` over a fixed list, for stories and the web demo. Make
 * it once, not per render: it's a component. */
export function staticThreads(
  threads: readonly StaticThread[],
): ComponentType<ResolveThreadProps> {
  return function StaticThreadResolver({ target, children }) {
    return createElement(
      Fragment,
      null,
      children(resolveFrom(threads, target)),
    );
  };
}

export const NO_SURFACE: ThreadSurface = {
  ResolveThread: staticThreads([]),
  subAgents: [],
  checkoutPath: null,
  currentPlanText: null,
};

// Provided by `ThreadTranscript` from its `surface` prop.
export const ThreadSurfaceContext = createContext<ThreadSurface>(NO_SURFACE);
