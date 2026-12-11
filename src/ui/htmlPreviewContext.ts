import { createContext } from "react";

/** What the transcript's host lets a preview do outside its frame: open it
 * in a tab of its own, save it as a file. Provided by `TabContentHost`, like
 * `RunCommandContext`; without it those buttons just don't show. */
export interface HtmlPreviewActions {
  open: (html: string) => void;
  save: (html: string) => void;
}

export const HtmlPreviewContext = createContext<HtmlPreviewActions | null>(
  null,
);
