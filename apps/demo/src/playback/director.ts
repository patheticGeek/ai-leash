// Decides which scene plays, and when the next one starts. One
// `createScenarioPlayer` per scene does the playing; this owns what a player
// doesn't know about: the tour through the scenes, a visitor who takes over,
// a page nobody is looking at, and a visitor who asked for less motion.
//
// When a scene ends:
//   - the tour (the default) starts the next one;
//   - a pinned scene (`?scene=`) plays again;
//   - once the visitor has touched the workspace (`hold`), its end stays, so
//     nothing is pulled out from under them. Picking a scene or pressing Play
//     lets go.
//
// An external store: `subscribe` and `getState` are what
// `useSyncExternalStore` takes.

import {
  createScenarioPlayer,
  type DemoClock,
  type DemoScene,
  type DemoStep,
  type PlayerState,
  SCENARIO_VERSION,
  type ScenarioPlayer,
  type SceneState,
  sceneDuration,
} from "@ai-leash/core/demo";

export interface DirectorState {
  scene: DemoScene;
  // Goes up each time a scene starts, from its start or again: what the
  // visitor changed in the last run is dropped.
  run: number;
  // Ms into the scene.
  position: number;
  // Playing, or would be if the page were on screen.
  isPlaying: boolean;
  // The visitor took over: the script no longer leads.
  isHeld: boolean;
  // Less motion: every scene is shown at its end and nothing plays, until the
  // visitor presses Play.
  isStill: boolean;
  shown: SceneState;
}

export interface Director {
  scenes: readonly DemoScene[];
  subscribe(onChange: () => void): () => void;
  getState(): DirectorState;
  // The scenario's time (ms since the epoch), for the `UiHost`.
  now(): number;
  // False when there's no such scene.
  showScene(id: string): boolean;
  setPlaying(isPlaying: boolean): void;
  hold(): void;
  // Jumps ahead to the next step `matches` accepts, and plays on from it.
  // False when none is left.
  skipTo(matches: (step: DemoStep) => boolean): boolean;
  setVisible(isVisible: boolean): void;
  setStill(isStill: boolean): void;
  dispose(): void;
}

export interface DirectorOptions {
  scenes: readonly DemoScene[];
  clock: DemoClock;
  epoch: number;
  // The scene to start with, which is then the only one that plays.
  pinned?: string | null;
  isStill?: boolean;
}

export function createDirector({
  scenes,
  clock,
  epoch,
  pinned = null,
  isStill: startsStill = false,
}: DirectorOptions): Director {
  const listeners = new Set<() => void>();
  const pinnedAt = scenes.findIndex((s) => s.id === pinned);
  const isPinned = pinnedAt >= 0;

  let index = Math.max(0, pinnedAt);
  let run = 0;
  let isPlaying = !startsStill;
  let isHeld = false;
  let isStill = startsStill;
  let isVisible = true;
  let isDisposed = false;
  let player: ScenarioPlayer;
  let latest: PlayerState;
  // The clock's time at `latest`.
  let latestAt = 0;
  let state: DirectorState;

  function publish() {
    state = {
      scene: scenes[index],
      run,
      position: latest.position,
      isPlaying: isPlaying && !isStill && !latest.ended,
      isHeld,
      isStill,
      shown: latest.scene,
    };
    for (const listener of listeners) listener();
  }

  function start(at: number) {
    player?.dispose();
    index = at;
    run++;
    const scene = scenes[index];
    // A new player says where it is while it's being made.
    let isReady = false;
    player = createScenarioPlayer({
      scenario: {
        version: SCENARIO_VERSION,
        title: scene.title,
        scenes: [scene],
      },
      clock,
      epoch,
      onState: (next) => {
        latest = next;
        latestAt = clock.now();
        if (!isReady) return;
        if (next.ended && !isHeld) advance();
        else publish();
      },
    });
    if (isStill) player.seek(sceneDuration(scene));
    isReady = true;
    publish();
    sync();
  }

  function advance() {
    start(isPinned ? index : (index + 1) % scenes.length);
  }

  // Runs or pauses the player to match what's wanted.
  function sync() {
    if (isPlaying && isVisible && !isStill && !latest.ended) player.play();
    else player.pause();
  }

  start(index);

  return {
    scenes,
    subscribe(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    getState: () => state,
    now() {
      // Time goes on at an end the visitor is looking at, as it would in the
      // app: what still runs there keeps counting.
      const isRunning =
        latest.playing || (latest.ended && isVisible && !isStill);
      const since = isRunning ? clock.now() - latestAt : 0;
      return epoch + latest.position + since;
    },
    showScene(id) {
      const at = scenes.findIndex((s) => s.id === id);
      if (at < 0 || isDisposed) return false;
      isHeld = false;
      isPlaying = true;
      start(at);
      return true;
    },
    setPlaying(next) {
      if (isDisposed) return;
      // Asked for by name: that goes before less motion.
      if (next && isStill) {
        isStill = false;
        isHeld = false;
        isPlaying = true;
        start(index);
        return;
      }
      isPlaying = next;
      if (next) {
        isHeld = false;
        if (latest.ended) return advance();
      }
      sync();
      publish();
    },
    hold() {
      if (isHeld || isDisposed) return;
      isHeld = true;
      publish();
    },
    skipTo(matches) {
      if (isDisposed) return false;
      const step = scenes[index].steps.find(
        (s) => s.at > latest.position && matches(s),
      );
      if (!step) return false;
      isPlaying = true;
      player.seek(step.at);
      sync();
      return true;
    },
    setVisible(next) {
      if (isVisible === next || isDisposed) return;
      isVisible = next;
      sync();
    },
    setStill(next) {
      if (isStill === next || isDisposed) return;
      isStill = next;
      isPlaying = !next;
      start(index);
    },
    dispose() {
      isDisposed = true;
      player.dispose();
      listeners.clear();
    },
  };
}
