import { useEffect, useState } from "react";

/** Whether the end of a list is on the screen, in whatever scrolls it.
 * `length` is the list's: where the end was before it grew doesn't count. */
export function useIsEndNear(end: Element | null, length: number): boolean {
  const [nearAt, setNearAt] = useState<number | null>(null);
  useEffect(() => {
    if (!end) return;
    const observer = new IntersectionObserver((entries) => {
      // The last one says how it is now.
      const isNear = entries[entries.length - 1]?.isIntersecting === true;
      setNearAt(isNear ? length : null);
    });
    observer.observe(end);
    return () => observer.disconnect();
  }, [end, length]);
  return end !== null && nearAt === length;
}
