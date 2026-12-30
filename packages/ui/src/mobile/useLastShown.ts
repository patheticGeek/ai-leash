import { useState } from "react";

/** What a sheet showed last, for it to still show on its way out. */
export function useLastShown<T extends string>(shown: T | null): T | null {
  const [last, setLast] = useState(shown);
  if (shown !== null && shown !== last) setLast(shown);
  return shown ?? last;
}
