"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

// The demo is a desktop window: it's laid out at this width and scaled to the
// laptop's screen. Below `WIDE` (the same width as in site.css) that would be
// too small to read, so it gets the frame's own size, where it shows one pane
// at a time.
const DEMO_WIDTH = 1440;
const WIDE = "(min-width: 900px)";

// The demo's scenes, in its order (`id`), each with its screenshot.
const VIEWS = [
  { id: "agent", label: "Agent thread", src: "/workspace.webp", alt: "An agent thread with a finished turn opened to show its steps, and a sub-agent running" },
  { id: "review", label: "Code review", src: "/review.webp", alt: "Two review comments on lines of the diff, ready to send to the agent as one review" },
  { id: "board", label: "Project board", src: "/board.webp", alt: "A project board with three tasks in progress, beside the project thread that started one of them" },
  { id: "connected-threads", label: "Connected threads", src: "/connected-threads.webp", alt: "A Claude Code thread being dragged into the message box of a GitHub Copilot thread" },
  { id: "switch-agents", label: "Switch agents", src: "/switch-agents.webp", alt: "A thread moved from Claude Code to GitHub Copilot to Antigravity, with the handoff note Copilot wrote opened" },
  { id: "mockups", label: "Mockups", src: "/mockups.webp", alt: "An agent reply with two live mockups and buttons to choose one" },
  { id: "side-thread", label: "Side thread", src: "/sidethread.webp", alt: "A side thread answering a question beside the main agent thread" },
  { id: "auto-resume", label: "Auto resume", src: "/rate-limit.webp", alt: "An agent thread with automatic resume armed after a usage limit" },
  { id: "distraction-killer", label: "Distraction killer", src: "/distraction-killer.webp", alt: "A phone beside the workspace, its whole screen taken over by a question from an agent" },
  { id: "palette", label: "Commands", src: "/commands.webp", alt: "The command palette searching threads and commands" },
];

const onWideChange = (onChange) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};
// Null in the exported HTML, so the page without JavaScript doesn't load the
// demo.
const useIsWide = () =>
  useSyncExternalStore(onWideChange, () => window.matchMedia(WIDE).matches, () => null);

// The laptop: the live demo over the screenshots. The radios pick a view, and
// without JavaScript site.css alone shows the checked one's screenshot.
export default function WorkspacePreview() {
  const [view, setView] = useState(VIEWS[0].id);
  // The view the visitor picked and the demo has yet to show.
  const wanted = useRef(null);
  const frame = useRef(null);
  const isWide = useIsWide();
  const controls = useRef(null);

  // Keeps the current view's button in the middle of the row as the tour goes
  // on. Only the row scrolls: `scrollIntoView` would move the page too.
  useEffect(() => {
    const row = controls.current;
    const label = row.querySelector(`[for="show-${view}"]`).getBoundingClientRect();
    const box = row.getBoundingClientRect();
    const isStill = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    row.scrollBy({
      left: label.left + label.width / 2 - (box.left + box.width / 2),
      behavior: isStill ? "auto" : "smooth",
    });
  }, [view]);

  const pick = (id) => {
    setView(id);
    wanted.current = id;
    showScene(frame.current, id);
  };
  // The demo says which scene it's on: when it loads, and as its tour goes on.
  const onScene = (id) => {
    if (wanted.current && wanted.current !== id) {
      // Picked before the demo was listening.
      showScene(frame.current, wanted.current);
      return;
    }
    wanted.current = null;
    if (VIEWS.some((v) => v.id === id)) setView(id);
  };

  return (
    <div className="laptop">
      {VIEWS.map(({ id, label }) => (
        <input
          key={id}
          className="carousel-input"
          type="radio"
          name="workspace-view"
          id={`show-${id}`}
          aria-label={`Show ${label.toLowerCase()}`}
          checked={view === id}
          onChange={() => pick(id)}
        />
      ))}
      <div className="laptop-screen">
        <div className="laptop-display">
          {VIEWS.map(({ id, src, alt }) => (
            <img key={id} className={`shot-${id}`} src={src} alt={alt} width={2160} height={1215} />
          ))}
          {isWide !== null && <LiveDemo frame={frame} isWide={isWide} onScene={onScene} />}
        </div>
      </div>
      <div className="laptop-base" aria-hidden="true" />
      <div ref={controls} className="carousel-controls" role="group" aria-label="Choose a workspace view">
        {VIEWS.map(({ id, label }, i) => (
          <label key={id} htmlFor={`show-${id}`}>{String(i + 1).padStart(2, "0")} <span>{label}</span></label>
        ))}
      </div>
    </div>
  );
}

function showScene(frame, id) {
  frame?.contentWindow?.postMessage({ type: "ai-leash-demo:scene", id }, window.location.origin);
}

// apps/demo's build, framed (its AGENTS.md has the messages). Hidden until it
// says it's running, so the screenshot shows while it loads, or if it can't.
function LiveDemo({ frame, isWide, onScene }) {
  const [isReady, setReady] = useState(false);
  // The visitor asked for less motion, so nothing plays until they say so.
  const [isStill, setStill] = useState(false);
  const [scale, setScale] = useState(null);

  useEffect(() => {
    const onMessage = (event) => {
      if (event.source !== frame.current?.contentWindow) return;
      if (event.origin !== window.location.origin) return;
      if (event.data?.type !== "ai-leash-demo:state") return;
      setReady(true);
      setStill(event.data.isStill);
      onScene(event.data.scene);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  });

  useEffect(() => {
    const screen = frame.current.parentElement;
    // The layout width, which the opening lid's 3D transform doesn't change.
    const observer = new ResizeObserver(() => setScale(screen.clientWidth / DEMO_WIDTH));
    observer.observe(screen);
    return () => observer.disconnect();
  }, [frame]);

  const play = () =>
    frame.current.contentWindow.postMessage({ type: "ai-leash-demo:play" }, window.location.origin);

  return (
    <>
      <iframe
        ref={frame}
        className="live-demo"
        src="/demo/?embed=1"
        title="Live demo of AI Leash: a scripted sample workspace"
        loading="lazy"
        data-ready={isReady && scale !== null}
        style={isWide ? { transform: `scale(${scale ?? 1})` } : undefined}
      />
      {isReady && isStill && (
        <button type="button" className="button button-primary play-demo" onClick={play}>
          Play demo
        </button>
      )}
    </>
  );
}
