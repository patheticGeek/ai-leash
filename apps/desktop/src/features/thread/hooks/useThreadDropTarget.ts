import { type RefObject, useEffect, useRef, useState } from "react";
import {
  registerThreadDropTarget,
  type ThreadDropState,
} from "@/lib/threadDrop";

// Makes a composer's dock a drop target for threads (`lib/threadDrop.ts`): a
// nav panel row, thread tab or task card dropped on it is written in as
// `@thread:<handle> ` (`insert`), and "Mention in thread" lands here when this
// is the composer used last. Returns what to show while a thread is dragged
// over it.
export function useThreadDropTarget(
  threadId: string | null,
  dockRef: RefObject<HTMLElement | null>,
  insert: (threadId: string) => void,
): ThreadDropState {
  const [state, setState] = useState<ThreadDropState>(null);
  const insertRef = useRef(insert);
  useEffect(() => {
    insertRef.current = insert;
  });
  useEffect(
    () =>
      registerThreadDropTarget({
        element: () => dockRef.current,
        threadId,
        insert: (id) => insertRef.current(id),
        setState,
      }),
    [threadId, dockRef],
  );
  return state;
}
