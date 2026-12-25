import * as stylex from "@stylexjs/stylex";
import { useEffect, useEffectEvent, useRef } from "react";

// A page of the project, from its own address (`crates/core/src/
// project_pages.rs`), so its links, stylesheets, scripts and images work. See
// docs/features/browser.md ("HTML files").
//
// `allow-same-origin` gives it the origin it was served from, never the app's:
// storage and modules work, the app's DOM and storage stay out of reach. The
// response's CSP keeps every request on that origin, and the app's own CSP
// (`index.html`'s `frame-src`) keeps the frame from being sent elsewhere. As in
// `HtmlPreview`, it can't navigate the app or open windows and dialogs.

const styles = stylex.create({
  frame: {
    display: "block",
    width: "100%",
    height: "100%",
    borderWidth: 0,
    // White unless the page paints a canvas, whatever the app's theme.
    colorScheme: "light",
    backgroundColor: "Canvas",
  },
});

// `project_pages.js` posts these. The page's own scripts can too, so each is
// only a claim, for the app to check.
const MESSAGE_KEY = "alProjectPage";

export interface ProjectPageFrameProps {
  /** Where to start; the page moves on by itself. Remount to load again. */
  src: string;
  title: string;
  /** A page loaded: its address, and the file it is, from the project's
   * folder. */
  onPage: (url: string, path: string) => void;
  /** A link to another site was clicked. */
  onLink: (url: string) => void;
  /** A link to a file that isn't a page was clicked: its address's path. */
  onFile: (path: string) => void;
}

export function ProjectPageFrame({
  src,
  title,
  onPage,
  onLink,
  onFile,
}: ProjectPageFrameProps) {
  const ref = useRef<HTMLIFrameElement>(null);

  const onMessage = useEffectEvent((e: MessageEvent) => {
    if (!ref.current || e.source !== ref.current.contentWindow) return;
    const message = (e.data as Record<string, unknown> | null)?.[MESSAGE_KEY];
    if (typeof message !== "object" || message === null) return;
    const { kind, url, path } = message as Record<string, unknown>;
    if (kind === "page" && typeof url === "string" && typeof path === "string")
      onPage(url, path);
    if (kind === "link" && typeof url === "string") onLink(url);
    if (kind === "file" && typeof path === "string") onFile(path);
  });
  useEffect(() => {
    const listener = (e: MessageEvent) => onMessage(e);
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, []);

  return (
    <iframe
      ref={ref}
      title={title}
      src={src}
      sandbox="allow-scripts allow-forms allow-same-origin"
      referrerPolicy="no-referrer"
      {...stylex.props(styles.frame)}
    />
  );
}
