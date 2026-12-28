/** "This phone can only read. Give it …": what's so, and what to do about it. */
export function splitReason(reason: string): [string, string | undefined] {
  const at = reason.indexOf(". ");
  return at < 0
    ? [reason, undefined]
    : [reason.slice(0, at), reason.slice(at + 2)];
}
