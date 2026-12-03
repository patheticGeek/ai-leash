// Sanrio-inspired colour "characters": each one retints the neutral dark theme
// (surfaces, accent) with its signature palette. Applied as an injected
// stylesheet over the theme's tokens; "none" removes it.

import { useSyncExternalStore } from "react";
import { LS_KEYS } from "./localStorageKeys";
import { api } from "./tauriApi";

export interface Character {
  id: string;
  name: string;
  blurb: string;
  headline: string;
  greeting: string;
  accent: string;
  onAccent: string;
  surface: string;
  body: string;
  card: string;
  border: string;
  // Brand-guide characters set the whole light palette; the rest retint dark.
  mode?: "light";
  text?: string;
  textSecondary?: string;
  info?: string;
  highlight?: string;
}

export const CHARACTERS: Character[] = [
  // Palette from Sanrio's Hello Kitty brand & approval guideline: Kitty red
  // (ribbon, section bands), overall blue, nose yellow, charcoal outline, on
  // white. Her bow is always red — never yellow (that is Mimmy's).
  {
    id: "hello-kitty",
    name: "Hello Kitty",
    blurb: "Inspired by her red ribbon, blue overalls and yellow nose.",
    headline: "What shall we work on together?",
    greeting: "A fresh thread, a friendly start.",
    mode: "light",
    accent: "#e81840",
    onAccent: "#ffffff",
    surface: "#ffffff",
    body: "#f6f2f3",
    card: "#ffffff",
    border: "#e8184040",
    text: "#2a2a2e",
    textSecondary: "#5b5b62",
    info: "#2f5aa8",
    highlight: "#f9d71c",
  },
  {
    id: "my-melody",
    name: "My Melody",
    blurb: "Soft pink hood, sweet and gentle.",
    headline: "What would you like to make today?",
    greeting: "Let's take it one step at a time.",
    accent: "#ff9ec7",
    onAccent: "#2a0f1b",
    surface: "#150f12",
    body: "#1d1519",
    card: "#271c22",
    border: "#ff9ec733",
  },
  {
    id: "kuromi",
    name: "Kuromi",
    blurb: "Punk purple with a pink skull.",
    headline: "Ready to shake things up?",
    greeting: "Pick a task and make it your own.",
    accent: "#b57cff",
    onAccent: "#12081f",
    surface: "#0e0a14",
    body: "#150f1e",
    card: "#1e1530",
    border: "#b57cff33",
  },
  {
    id: "cinnamoroll",
    name: "Cinnamoroll",
    blurb: "Sky blue and cloud-soft.",
    headline: "What shall we dream up today?",
    greeting: "A little idea can go a long way.",
    accent: "#6cc4ff",
    onAccent: "#04121c",
    surface: "#0b1117",
    body: "#101820",
    card: "#16212c",
    border: "#6cc4ff33",
  },
  {
    id: "pompompurin",
    name: "Pompompurin",
    blurb: "Custard yellow with a brown beret.",
    headline: "What would you like to work on?",
    greeting: "Get comfortable and start something sweet.",
    accent: "#ffcf4a",
    onAccent: "#241a05",
    surface: "#12100a",
    body: "#1a160d",
    card: "#241e11",
    border: "#ffcf4a33",
  },
  {
    id: "pochacco",
    name: "Pochacco",
    blurb: "Sporty, fresh and bright.",
    headline: "Ready for a new project?",
    greeting: "Let's get moving, one task at a time.",
    accent: "#4ad8a0",
    onAccent: "#04180f",
    surface: "#0a110e",
    body: "#101a15",
    card: "#16241d",
    border: "#4ad8a033",
  },
  {
    id: "keroppi",
    name: "Keroppi",
    blurb: "Pond green with a red-bow pop.",
    headline: "What shall we hop into?",
    greeting: "There's a new idea waiting to be explored.",
    accent: "#6fdc5a",
    onAccent: "#07160a",
    surface: "#0b110b",
    body: "#111a11",
    card: "#182418",
    border: "#6fdc5a33",
  },
];

export const NO_CHARACTER = "none";
const STYLE_ID = "ai-leash-character";
let selectedCharacterId = NO_CHARACTER;
let pendingSelection = Promise.resolve();

export function getCharacterId(): string {
  return selectedCharacterId;
}

export function characterMode(id: string): "light" | "dark" {
  return CHARACTERS.find((c) => c.id === id)?.mode ?? "dark";
}

const listeners = new Set<() => void>();
export function subscribeCharacter(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function notifyCharacterChanged() {
  for (const fn of listeners) fn();
}

export function useCharacterId() {
  return useSyncExternalStore(subscribeCharacter, getCharacterId);
}

export function applyCharacter(id: string) {
  document.getElementById(STYLE_ID)?.remove();
  const c = CHARACTERS.find((x) => x.id === id);
  if (!c) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  // !important: the theme's tokens may be set inline on the Theme element.
  style.textContent = `[data-astryx-theme] {
  --color-accent: ${c.accent} !important;
  --color-text-accent: ${c.accent} !important;
  --color-icon-accent: ${c.accent} !important;
  --color-accent-muted: color-mix(in srgb, ${c.accent} 35%, #000) !important;
  --color-on-accent: ${c.onAccent} !important;
  --color-background-surface: ${c.surface} !important;
  --color-background-body: ${c.body} !important;
  --color-background-muted: ${c.body} !important;
  --color-background-card: ${c.card} !important;
  --color-background-popover: ${c.card} !important;
  --color-border-emphasized: ${c.border} !important;${
    c.text
      ? `
  --color-text-primary: ${c.text} !important;
  --color-text-secondary: ${c.textSecondary} !important;
  --color-text-info: ${c.info} !important;
  --color-text-blue: ${c.info} !important;
  --color-border-blue: ${c.info} !important;
  --color-text-yellow: ${c.text} !important;
  --color-border-yellow: ${c.highlight} !important;`
      : ""
  }
}`;
  document.head.appendChild(style);
}

export function setCharacter(id: string): Promise<void> {
  const update = pendingSelection.then(async () => {
    await api.setCharacterTheme(id);
    selectedCharacterId = id;
    applyCharacter(id);
    notifyCharacterChanged();
  });
  // A failed selection is reported to its caller, but must not block retries.
  pendingSelection = update.catch(() => {});
  return update;
}

export async function bootCharacter() {
  const snapshot = await api.getCharacterTheme();
  const id = snapshot.persisted
    ? snapshot.id
    : (CHARACTERS.find((c) => c.id === localStorage.getItem(LS_KEYS.character))
        ?.id ?? NO_CHARACTER);
  if (!snapshot.persisted) await api.setCharacterTheme(id);
  selectedCharacterId = id;
  applyCharacter(id);
}
