import { useState } from "react";

// Whether `isOpen` has been true at any point: for mounting a dialog only
// once it's first opened, then keeping it mounted so it can animate shut.
// An Astryx `Dialog` renders its contents while closed, which for a screen
// with several dialogs (the board) is most of what it mounts, and all of
// what React re-runs each time the screen is shown again.
export function useHasOpened(isOpen: boolean): boolean {
  const [hasOpened, setHasOpened] = useState(isOpen);
  if (isOpen && !hasOpened) setHasOpened(true);
  return hasOpened || isOpen;
}
