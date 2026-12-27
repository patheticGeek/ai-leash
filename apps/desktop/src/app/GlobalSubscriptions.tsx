import { useEffect } from "react";
import { useModelsRefresh } from "../data/agents";
import { followBoardSummaries } from "../data/board";
import { followConnectivity } from "../data/connectivity";
import { followUsage } from "../data/usage";
import { useBrowserEvents } from "../features/browser/useBrowserEvents";
import { useConnectRequests } from "../features/notifications/useConnectRequests";
import { useNotifications } from "../features/notifications/useNotifications";
import { followOpenedFiles } from "../features/side-panel/tabs/followOpenedFiles";
import { useActiveCheckout } from "../lib/useActiveCheckout";
import { followHostChanges } from "../store/hostChanges";
import { followTerminals } from "../store/hostTerminals";
import { followPrompts } from "../store/prompts";
import { useFollowedCheckout } from "../store/shownCheckout";

// Every app-wide listener, in a component of its own that renders nothing: what
// they subscribe to (the thread list, …) re-renders this, not the whole shell.
export default function GlobalSubscriptions() {
  // Always on, whichever tab is open: what the tabs read stays there while
  // they're closed.
  useFollowedCheckout(useActiveCheckout());
  // Always on — any thread's agent can show the user a file.
  useEffect(followOpenedFiles, []);
  // Always on — what's on screen can change or go by someone else's doing: an
  // agent, or another client of the host.
  useEffect(followHostChanges, []);
  // Always on — a phone can name or end a shell that has a tab here.
  useEffect(followTerminals, []);
  // Always on — any thread can ask for a permission or have a question.
  useEffect(followPrompts, []);
  // Always on — the palette and the nav panel's cards have every board's counts.
  useEffect(followBoardSummaries, []);
  // Always on — keeps every thread's spend (hover card, Sub-agents tab) and
  // Settings > Usage live, open or not.
  useEffect(followUsage, []);
  // Always on — a new model shows in every picker.
  useModelsRefresh();
  // Always on — reports the threads on screen for desktop notifications and
  // opens the thread a clicked one names.
  useNotifications();
  // Always on — a phone may ask to connect at any time.
  useEffect(followConnectivity, []);
  useConnectRequests();
  // Always on — a browser tab's page loads on while it's hidden, and hands
  // the app its shortcuts.
  useBrowserEvents();
  return null;
}
