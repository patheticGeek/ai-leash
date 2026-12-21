import { useState } from "react";
import { nodeIds, type RunningNode } from "./runningItems";

// Rows that come and go in a `RunningTree`: a row that stops running stays,
// showing what it last was, while its exit plays (`presenceXstyle`), and is
// dropped on its `animationend`. Rows there from the start don't play an
// entrance (the tree around them is already arriving); later ones do.

export interface PresentNode extends Omit<RunningNode, "children"> {
  isLeaving: boolean;
  children?: PresentNode[];
}

const leaving = (n: PresentNode): PresentNode => ({
  ...n,
  isLeaving: true,
  children: n.children?.map(leaving),
});

function merge(
  kept: PresentNode[],
  current: RunningNode[],
  live: Set<string>,
): PresentNode[] {
  const out: PresentNode[] = current.map((n) => {
    const children = merge(
      kept.find((k) => k.id === n.id)?.children ?? [],
      n.children ?? [],
      live,
    );
    return {
      ...n,
      isLeaving: false,
      children: children.length > 0 ? children : undefined,
    };
  });
  // Each row that left goes back where it was: after the row it followed.
  let at = 0;
  for (const k of kept) {
    if (live.has(k.id)) {
      const i = out.findIndex((o) => o.id === k.id);
      if (i >= 0) at = i + 1;
      continue;
    }
    out.splice(at, 0, leaving(k));
    at++;
  }
  return out;
}

// `current` with the rows of `kept` it no longer has put back, as leaving.
// A row that moved (to another parent) isn't leaving.
export function mergeLeaving(
  kept: PresentNode[],
  current: RunningNode[],
): PresentNode[] {
  return merge(kept, current, new Set(nodeIds(current)));
}

// `nodes` without the row `id` (and its children).
export function dropNode(nodes: PresentNode[], id: string): PresentNode[] {
  return nodes
    .filter((n) => n.id !== id)
    .map((n) =>
      n.children ? { ...n, children: dropNode(n.children, id) } : n,
    );
}

// The tree's shape: which rows, where, leaving or not.
function shape(nodes: PresentNode[]): string {
  return nodes
    .map((n) => `${n.id}${n.isLeaving ? "-" : ""}(${shape(n.children ?? [])})`)
    .join(",");
}

export function useRowPresence(current: RunningNode[]) {
  const [kept, setKept] = useState<PresentNode[]>(() =>
    mergeLeaving([], current),
  );
  const [initial] = useState(() => new Set(nodeIds(current)));
  const nodes = mergeLeaving(kept, current);
  // Derived during render, as `usePresence` does: kept only changes when
  // the shape does, so this settles after one pass.
  if (shape(nodes) !== shape(kept)) setKept(nodes);
  return {
    nodes,
    isNew: (id: string) => !initial.has(id),
    drop: (id: string) => setKept((k) => dropNode(k, id)),
  };
}
