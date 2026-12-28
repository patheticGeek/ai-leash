import { type RefObject, useEffect, useRef, useState } from "react";
import {
  type DropMention,
  registerThreadDropTarget,
  type ThreadDropState,
} from "@/lib/threadDrop";

// Makes a composer's dock a drop target for mentions (`lib/threadDrop.ts`): a
// nav panel row, task card or tab (a thread's, a file's, a terminal's or a
// Browser tab) dropped on it is written in as its token (`insert`), and
// "Mention in thread" lands here when this is the composer used last. Returns
// what the box shows while one is dragged over it.
export function useThreadDropTarget(
  threadId: string | null,
  dockRef: RefObject<HTMLElement | null>,
  insert: (mention: DropMention) => void,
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
        insert: (mention) => insertRef.current(mention),
        setState,
      }),
    [threadId, dockRef],
  );
  return state;
}
