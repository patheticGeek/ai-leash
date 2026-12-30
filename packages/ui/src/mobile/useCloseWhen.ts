import { useEffect, useRef } from "react";

/** Closes a sheet that has nothing left to show: what it was about is gone, or
 * the page was loaded anew with it open. */
export function useCloseWhen(isPointless: boolean, close: () => void) {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (isPointless) latest.current();
  }, [isPointless]);
}
