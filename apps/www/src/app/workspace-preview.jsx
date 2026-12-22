"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

// The demo is a desktop window: it's laid out at this width and scaled to the
// laptop's screen. Below this page width it would be too small to use, so the
// screenshots stay (the same width as in site.css).
const DEMO_WIDTH = 1440;
const WIDE = "(min-width: 900px)";

// The demo's scenes, in its order (`id`), each with its screenshot.
const VIEWS = [
  { id: "agent", label: "Agent thread", src: "/workspace.webp", alt: "AI Leash showing an active agent thread, a running sub-agent and test command, and the project diff" },
  { id: "board", label: "Project board", src: "/board.webp", alt: "AI Leash project board alongside a project thread exchanging messages with two task threads" },
  { id: "side-thread", label: "Side thread", src: "/sidethread.webp", alt: "A working agent thread with selected text and controls to quote it into a side thread" },
  { id: "palette", label: "Commands", src: "/commands.webp", alt: "The command palette listing commands and their keyboard shortcuts" },
  { id: "auto-resume", label: "Auto resume", src: "/rate-limit.webp", alt: "An agent thread with automatic resume armed after a usage limit" },
];

const onWideChange = (onChange) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};
// Never in the exported HTML, so the page without JavaScript, or on a phone,
// doesn't load the demo.
const useIsWide = () =>
  useSyncExternalStore(onWideChange, () => window.matchMedia(WIDE).matches, () => false);

// The laptop: the live demo over the screenshots. The radios pick a view, and
// without JavaScript site.css alone shows the checked one's screenshot.
export default function WorkspacePreview() {
  const [view, setView] = useState(VIEWS[0].id);
  // The view the visitor picked and the demo has yet to show.
  const wanted = useRef(null);
  const frame = useRef(null);
  const isWide = useIsWide();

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
          {isWide && <LiveDemo frame={frame} onScene={onScene} />}
        </div>
      </div>
      <div className="laptop-base" aria-hidden="true" />
      <div className="carousel-controls" role="group" aria-label="Choose a workspace view">
        {VIEWS.map(({ id, label }, i) => (
          <label key={id} htmlFor={`show-${id}`}>0{i + 1} <span>{label}</span></label>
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
function LiveDemo({ frame, onScene }) {
  const [isReady, setReady] = useState(false);
  const [scale, setScale] = useState(null);

  useEffect(() => {
    const onMessage = (event) => {
      if (event.source !== frame.current?.contentWindow) return;
      if (event.origin !== window.location.origin) return;
      if (event.data?.type !== "ai-leash-demo:state") return;
      setReady(true);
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

  return (
    <iframe
      ref={frame}
      className="live-demo"
      src="/demo/?embed=1"
      title="Live demo of AI Leash: a scripted sample workspace"
      loading="lazy"
      data-ready={isReady && scale !== null}
      style={{ transform: `scale(${scale ?? 1})` }}
    />
  );
}
