// The page's side of being framed: the parent page picks a scene and hears
// which one is on. See AGENTS.md, "The postMessage API".

import type { Director } from "./director";

export const SCENE_MESSAGE = "ai-leash-demo:scene";
export const PLAY_MESSAGE = "ai-leash-demo:play";
export const STATE_MESSAGE = "ai-leash-demo:state";

export interface DemoStateMessage {
  type: typeof STATE_MESSAGE;
  // The scene on screen, and all of them in order.
  scene: string;
  scenes: { id: string; title: string }[];
  isPlaying: boolean;
  // The visitor asked for less motion: scenes don't play or change on their
  // own until `PLAY_MESSAGE`.
  isStill: boolean;
}

export interface DemoOptions {
  // `?scene=<id>`: the one scene to show.
  scene: string | null;
  // `?embed=1`: no chrome of the demo's own.
  isEmbed: boolean;
}

export function readOptions(search: string): DemoOptions {
  const params = new URLSearchParams(search);
  return {
    scene: params.get("scene"),
    isEmbed: params.get("embed") === "1",
  };
}

function stateMessage(director: Director): DemoStateMessage {
  const { scene, isPlaying, isStill } = director.getState();
  return {
    type: STATE_MESSAGE,
    scene: scene.id,
    scenes: director.scenes.map(({ id, title }) => ({ id, title })),
    isPlaying,
    isStill,
  };
}

// Connects `director` to the page framing `self`; nothing when there's none.
// Returns the way to disconnect it.
export function connectEmbed(director: Director, self: Window): () => void {
  const parent = self.parent;
  if (parent === self) return () => {};

  let sent = "";
  // Only what changed, not every step of the scene. There's nothing private
  // in it, so it's for any origin.
  const send = (isAsked: boolean) => {
    const message = stateMessage(director);
    const key = `${message.scene} ${message.isPlaying} ${message.isStill}`;
    if (key === sent && !isAsked) return;
    sent = key;
    parent.postMessage(message, "*");
  };
  const onMessage = (event: MessageEvent) => {
    if (event.source !== parent) return;
    const data: unknown = event.data;
    if (typeof data !== "object" || data === null) return;
    const { type, id } = data as { type?: unknown; id?: unknown };
    if (type === PLAY_MESSAGE) director.setPlaying(true);
    else if (type !== SCENE_MESSAGE) return;
    else if (typeof id === "string") director.showScene(id);
    // Always answered, so a parent that started listening late can ask.
    send(true);
  };
  self.addEventListener("message", onMessage);
  const unsubscribe = director.subscribe(() => send(false));
  send(true);
  return () => {
    self.removeEventListener("message", onMessage);
    unsubscribe();
  };
}
