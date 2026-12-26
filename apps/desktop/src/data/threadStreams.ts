import { createThreadStreams } from "@ai-leash/client/threads";
import { host } from "../lib/host";

// The window's open threads (`@ai-leash/client`'s `threadStreams.ts`). What
// holds a thread's stream here: the `ThreadView` reading it, which also starts
// it, and the tab's keeper (`ThreadStreamKeeper`), which sits outside the tab's
// `<Activity>` and so keeps holding it while the tab is hidden and paused
// (`pauseWhenHidden` in `tabKinds.ts`). It's let go of when the tab closes or
// the primary thread switches thread.
export const threadStreams = createThreadStreams(host);
