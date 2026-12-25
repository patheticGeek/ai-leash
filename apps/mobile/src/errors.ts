export const messageOf = (e: unknown) =>
  e instanceof Error ? e.message : String(e);

export const codeOf = (e: unknown) => (e as { code?: string } | null)?.code;

/** The answer never came: it may have been done all the same. */
export const isUncertain = (e: unknown) =>
  ["connection_lost", "timeout"].includes(codeOf(e) ?? "");
