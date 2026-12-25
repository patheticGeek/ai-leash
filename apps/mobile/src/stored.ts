// What the phone keeps of its own for each computer, such as what's picked for
// its next thread. In storage rather than in a screen, as Android ends the page
// whenever it likes.

const listeners = new Set<() => void>();

const prefixOf = (computerId: string) => `draft ${computerId} `;

export const storedKey = (computerId: string, what: string) =>
  prefixOf(computerId) + what;

/** `null` takes it away. */
export function store(key: string, value: object | null) {
  if (value) localStorage.setItem(key, JSON.stringify(value));
  else localStorage.removeItem(key);
  for (const listener of listeners) listener();
}

/** What's missing in it is as in `otherwise`. */
export function parseStored<T extends object>(
  stored: string | null,
  otherwise: T,
): T {
  try {
    return { ...otherwise, ...JSON.parse(stored ?? "{}") };
  } catch {
    return otherwise;
  }
}

/** Of a computer that's removed. */
export function forgetStored(computerId: string) {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(prefixOf(computerId))) localStorage.removeItem(key);
  }
}

export function subscribeStored(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
