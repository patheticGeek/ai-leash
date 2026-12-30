// A host answers requests in any order, and may do them in any order too.
// For writes where the last one asked must be the one that stays.

/** Runs what it's given one after the other, whether or not one fails: the host
 * works on a window's requests side by side. */
export function createInOrder(): <T>(run: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (run) => {
    const done = last.then(run);
    last = done.catch(() => {});
    return done;
  };
}
