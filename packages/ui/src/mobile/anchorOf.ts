import type { HostComment } from "@ai-leash/core/host";

/** Where a comment's lines are now: the computer says, but for one just
 * written. */
export const anchorOf = ({ anchor, startLine, endLine }: HostComment) =>
  anchor ?? { startLine, endLine, outdated: false };
