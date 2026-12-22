import {
  dropNode,
  mergeLeaving,
  nodeIds,
  type PresentNode,
  type RunningNode,
  treeShape,
} from "@ai-leash/core/workspace";
import { useState } from "react";

// `RunningTree`'s rows as they come and go: see `mergeLeaving` (core).
export function useRowPresence(current: RunningNode[]) {
  const [kept, setKept] = useState<PresentNode[]>(() =>
    mergeLeaving([], current),
  );
  const [initial] = useState(() => new Set(nodeIds(current)));
  const nodes = mergeLeaving(kept, current);
  // Derived during render, as `usePresence` does: kept only changes when
  // the shape does, so this settles after one pass.
  if (treeShape(nodes) !== treeShape(kept)) setKept(nodes);
  return {
    nodes,
    isNew: (id: string) => !initial.has(id),
    drop: (id: string) => setKept((k) => dropNode(k, id)),
  };
}
