import { DEFAULT_WATCHER_EXCLUDE } from "@ai-leash/core/workspace";
import { useState } from "react";

const toText = (patterns: string[]) => patterns.join("\n");

const toPatterns = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

const sameList = (a: string[], b: string[]) =>
  a.length === b.length && a.every((p, i) => p === b[i]);

/** The list of them as it's edited: as text, saved when the field loses focus,
 * as each save rebuilds the file watcher, and the computer tidies the list
 * (trims, drops blank lines), which would fight the cursor if it came back per
 * keystroke. */
export function useExcludeDraft(
  saved: string[],
  onSave: (patterns: string[]) => Promise<void>,
) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function save(patterns: string[]) {
    if (sameList(patterns, saved)) {
      setDraft(null);
      setError(null);
      return;
    }
    onSave(patterns).then(
      () => {
        setDraft(null);
        setError(null);
      },
      (e) => setError(e instanceof Error ? e.message : String(e)),
    );
  }

  return {
    text: draft ?? toText(saved),
    // What's typed and not saved yet. Null: nothing.
    unsaved: draft === null ? null : toPatterns(draft),
    error,
    isDefault: sameList(saved, DEFAULT_WATCHER_EXCLUDE) && draft === null,
    onChange: (text: string) => {
      setDraft(text);
      setError(null);
    },
    onBlur: () => {
      if (draft !== null) save(toPatterns(draft));
    },
    reset: () => save(DEFAULT_WATCHER_EXCLUDE),
  };
}
