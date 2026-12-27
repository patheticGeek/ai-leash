// What the phone keeps of one computer, to read while it can't be reached: the
// lists as last told, and every thread that was opened. As JSON, in Android's
// cache folder (`HostLink.writeKept`), with no limit of the app's own.

import type { KeptCopy, KeptThreads } from "@ai-leash/client/threads";
import type { Lists } from "@ai-leash/core/remote";
import type { HostLink } from "./hostLink";

export interface KeptLists {
  listed: Lists;
  all: Lists;
}

export interface Kept {
  threads: KeptThreads;
  lists: {
    read: () => Promise<KeptLists | null>;
    write: (lists: KeptLists) => void;
  };
}

export function createKept(link: HostLink, computerId: string): Kept {
  // One after the other: a later copy must not be overtaken by an earlier one.
  let last = Promise.resolve();
  const write = (name: string, value: unknown) => {
    const text = JSON.stringify(value);
    // Without room for it there's just no copy.
    last = last
      .then(() => link.writeKept(computerId, name, text))
      .catch(() => {});
  };
  // One that can't be read is as good as none.
  const read = async <T>(name: string): Promise<T | null> => {
    try {
      await last;
      const text = await link.readKept(computerId, name);
      return text === null ? null : (JSON.parse(text) as T);
    } catch {
      return null;
    }
  };
  const nameOf = (threadId: string) => `thread-${threadId}`;
  return {
    threads: {
      read: (id) => read<KeptCopy>(nameOf(id)),
      write: (id, copy) => write(nameOf(id), copy),
    },
    lists: {
      read: () => read<KeptLists>("lists"),
      write: (lists) => write("lists", lists),
    },
  };
}
