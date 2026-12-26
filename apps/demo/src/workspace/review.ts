// A thread's draft review comments: the script's, and any the visitor left
// in the Diff tab.

import type { DemoComment, DemoThreadState } from "@ai-leash/core/demo";
import type { ReviewComment } from "@ai-leash/core/types";
import { linesOf } from "@ai-leash/core/workspace";
import type { DiffReview } from "@ai-leash/ui/panels";
import { textsOf } from "./diff";
import { checkoutOf } from "./project";
import { savesComment } from "./sceneData";
import { saveKeys } from "./shortcuts";
import type { Demo } from "./useDemo";

export function reviewOf(
  demo: Demo,
  { meta, state, comment, comments }: DemoThreadState,
): DiffReview {
  const { visitor, change, say, skipTo } = demo;
  const { path: checkout } = checkoutOf(meta.id);
  const texts = textsOf(state.entries, checkout);
  const placed = ({ path, startLine, endLine }: DemoComment) => {
    const snippet = linesOf(texts.get(path) ?? "", startLine, endLine);
    return { path, startLine, endLine, snippet };
  };
  const scripted = comments.map(
    (c, i): ReviewComment => ({
      ...placed(c),
      id: `script-${i}`,
      body: c.body,
      createdAtMs: 0,
      anchor: { startLine: c.startLine, endLine: c.endLine },
    }),
  );
  const own = visitor.comments[meta.id] ?? [];
  const setOwn = (next: readonly ReviewComment[]) =>
    change({ comments: { ...visitor.comments, [meta.id]: next } });
  const isOwn = (id: string) => own.some((c) => c.id === id);
  const written = comment && placed(comment);

  return {
    saveKeys,
    // Those the visitor left can only be on the files as they end up: nothing
    // is written after.
    comments: [...scripted, ...own],
    onAdd(path, target, body) {
      if (written?.path === path && written.startLine === target.startLine) {
        skipTo(savesComment, "The app saves it as a draft.");
        return;
      }
      const { startLine, endLine } = target;
      setOwn([
        ...own,
        {
          ...target,
          id: crypto.randomUUID(),
          path,
          body,
          createdAtMs: demo.position,
          anchor: { startLine, endLine },
        },
      ]);
    },
    onEdit(id, body) {
      if (isOwn(id)) {
        setOwn(own.map((c) => (c.id === id ? { ...c, body } : c)));
      } else say("The app changes the comment. This demo sends it as it was.");
    },
    onDelete(id) {
      if (isOwn(id)) setOwn(own.filter((c) => c.id !== id));
      else say("The app deletes the comment. This demo sends it.");
    },
    draft: written &&
      comment && {
        path: written.path,
        target: written,
        body: comment.body,
        onCancel: () => say("The app drops the comment. This demo sends it."),
      },
  };
}
