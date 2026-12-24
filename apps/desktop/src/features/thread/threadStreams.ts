import { createThreadStreams } from "@ai-leash/client/threads";
import { qk } from "../../data/keys";
import {
  forgetPrefetchedThreadHistory,
  getPrefetchedThreadHistory,
  setLiveStreamCheck,
} from "../../data/threadHistory";
import type { GeneratingState } from "../../lib/generatingQuery";
import { host } from "../../lib/hostApi";
import { queryClient } from "../../lib/queryClient";
import { useAppStore } from "../../store";

// This app's thread streams: each open thread's live state, kept outside
// React by `@ai-leash/client/threads` (which documents how they work), wired
// to this app's store and queries. The `ThreadView` showing a thread starts
// its stream, and the tab's keeper (`ThreadStreamKeeper`), which sits outside
// the tab's `<Activity>`, keeps holding it while the tab is hidden.
export const threadStreams = createThreadStreams(host, {
  isRunning: (id) =>
    queryClient.getQueryData<GeneratingState>(qk.generating(id))?.active ??
    false,
  onTitle: (id, title) => useAppStore.getState().setThreadTitle(id, title),
  // Batched per frame there (`store/subAgentSlice.ts`).
  onSubAgentEntries: (subThreadId, update) =>
    useAppStore.getState().setSubAgentEntries(subThreadId, update),
  // What `openThread` read while switching here.
  prefetched: {
    peek: getPrefetchedThreadHistory,
    forget: forgetPrefetchedThreadHistory,
  },
});

setLiveStreamCheck(threadStreams.has);
