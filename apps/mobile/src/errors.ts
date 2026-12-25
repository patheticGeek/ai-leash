export const messageOf = (e: unknown) =>
  e instanceof Error ? e.message : String(e);

export const codeOf = (e: unknown) => (e as { code?: string } | null)?.code;

/** The answer never came: it may have been done all the same. */
export const isUncertain = (e: unknown) =>
  ["connection_lost", "timeout"].includes(codeOf(e) ?? "");

/** Why something the user wrote didn't go, or that nobody knows whether it
 * did. */
export function explainSending(e: unknown): string {
  const why = messageOf(e);
  return isUncertain(e)
    ? `${why} It may have been done all the same: look before you send it again.`
    : why;
}

export const nullIfGone = (e: unknown) => {
  if (codeOf(e) === "not_found") return null;
  throw e;
};
