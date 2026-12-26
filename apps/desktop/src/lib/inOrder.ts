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
