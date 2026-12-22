import { useState } from "react";
import { LS_KEYS } from "../../lib/localStorageKeys";
import { localStorageJson } from "../../store/localStorageJson";

// Which of a project's swimlanes are folded, by lane (an epic id, or
// "none"), and the toggle. Stored for every project together, as
// `${projectRoot}\n${lane}`, and remembered across restarts.
export function useCollapsedLanes(
  projectRoot: string,
): [ReadonlySet<string>, (lane: string) => void] {
  const [stored, setStored] = useState(() => {
    const read = localStorageJson.read<unknown>(
      LS_KEYS.boardCollapsedLanes,
      [],
    );
    return new Set<string>(Array.isArray(read) ? read : []);
  });
  const prefix = `${projectRoot}\n`;
  const lanes = new Set(
    [...stored]
      .filter((entry) => entry.startsWith(prefix))
      .map((entry) => entry.slice(prefix.length)),
  );
  const toggle = (lane: string) => {
    const next = new Set(stored);
    if (!next.delete(prefix + lane)) next.add(prefix + lane);
    localStorageJson.write(LS_KEYS.boardCollapsedLanes, [...next]);
    setStored(next);
  };
  return [lanes, toggle];
}
