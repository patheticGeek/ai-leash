import { SceneSwitcher } from "@ai-leash/ui/demo";
import { UiHostProvider, useUiHost } from "@ai-leash/ui/host";
import { useEffect } from "react";
import type { Director } from "./playback/director";
import { useIsNarrow } from "./workspace/narrow";
import { useDemo } from "./workspace/useDemo";
import { Workspace } from "./workspace/Workspace";

const NOTE = "A scripted demo of AI Leash. No agent runs here.";

export default function App({
  director,
  isEmbed,
}: {
  director: Director;
  // Framed by a page with controls of its own: just the workspace.
  isEmbed: boolean;
}) {
  const demo = useDemo(director);
  const host = useUiHost();
  const isNarrow = useIsNarrow();

  // Once the visitor works in it, the scene stays put (`Director.hold`).
  // Only what a person did counts, not what the script or a test dispatches.
  useEffect(() => {
    const onInput = (event: Event) => {
      if (event.isTrusted) director.hold();
    };
    // A press in an HTML preview stays in its own frame. All that shows here is
    // where the focus went, and no event says so when this page is framed too.
    const previews = window.setInterval(() => {
      if (document.activeElement instanceof HTMLIFrameElement) director.hold();
    }, 500);
    // In the capture phase, so a press on the switcher holds before its
    // click lets go again.
    const options = { capture: true, passive: true };
    window.addEventListener("pointerdown", onInput, options);
    window.addEventListener("keydown", onInput, options);
    return () => {
      window.removeEventListener("pointerdown", onInput, options);
      window.removeEventListener("keydown", onInput, options);
      window.clearInterval(previews);
    };
  }, [director]);

  return (
    <UiHostProvider
      host={{
        ...host,
        openPath: (path) =>
          demo.say(`The app opens ${path} beside the thread.`),
      }}
    >
      <Workspace
        demo={demo}
        isFramed={isEmbed}
        banner={
          !isEmbed && (
            <SceneSwitcher
              note={NOTE}
              isCompact={isNarrow}
              scenes={director.scenes}
              sceneId={demo.scene.id}
              onSceneChange={director.showScene}
              isPlaying={demo.isPlaying}
              onPlayingChange={director.setPlaying}
            />
          )
        }
      />
    </UiHostProvider>
  );
}
