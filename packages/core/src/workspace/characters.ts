// The Sanrio-inspired character themes Settings > Sanrio offers, as data:
// each one's palette (the desktop applies it over the theme's tokens), its
// new-thread greeting, and the wording it gives the composer and the
// activity labels. Which one is selected lives in the backend
// (`crates/core/src/character.rs`); the desktop reads it.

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

/** The id that means no theme: the default look and wording. */
export const NO_CHARACTER = "none";

export function findCharacter(id: string): Character | undefined {
  return CHARACTERS.find((c) => c.id === id);
}

/**
 * A character's palette as CSS over the Astryx theme's tokens, for an app to
 * add to its page (`!important`: the theme may set them inline on its
 * element). The theme's own look needs none.
 */
export function characterStylesheet(c: Character): string {
  return `[data-astryx-theme] {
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
}

/** The colour scheme a character uses: Hello Kitty's is light. */
export function characterMode(id: string): "light" | "dark" {
  return findCharacter(id)?.mode ?? "dark";
}

export interface CharacterCopy {
  composer: string;
  workingFor: string;
  workedFor: string;
  worked: string;
  waiting: string;
}

const DEFAULT_COPY: CharacterCopy = {
  composer: "Ask the agent",
  workingFor: "Working for",
  workedFor: "Worked for",
  worked: "Worked",
  waiting: "Waiting",
};

const CHARACTER_COPY = new Map<string, CharacterCopy>(
  Object.entries({
    "hello-kitty": {
      composer: "Ask the agent together",
      workingFor: "Working together for",
      workedFor: "Worked together for",
      worked: "Worked together",
      waiting: "Waiting for our agent",
    },
    "my-melody": {
      composer: "Ask the agent something",
      workingFor: "Working gently for",
      workedFor: "Worked gently for",
      worked: "Worked gently",
      waiting: "Waiting for the agent, one moment",
    },
    kuromi: {
      composer: "Give the agent a challenge",
      workingFor: "Working with a spark for",
      workedFor: "Worked with a spark for",
      worked: "Worked with a spark",
      waiting: "Waiting for the agent to jump in",
    },
    cinnamoroll: {
      composer: "Tell the agent your idea",
      workingFor: "Working on your idea for",
      workedFor: "Worked on your idea for",
      worked: "Worked on your idea",
      waiting: "Waiting for the agent to reply",
    },
    pompompurin: {
      composer: "Share a task with the agent",
      workingFor: "Working steadily for",
      workedFor: "Worked steadily for",
      worked: "Worked steadily",
      waiting: "Waiting for the agent, get comfy",
    },
    pochacco: {
      composer: "Set the agent a task",
      workingFor: "Working on the task for",
      workedFor: "Worked on the task for",
      worked: "Worked on the task",
      waiting: "Waiting for the agent to get started",
    },
    keroppi: {
      composer: "Tell the agent what to explore",
      workingFor: "Working through the task for",
      workedFor: "Worked through the task for",
      worked: "Worked through the task",
      waiting: "Waiting for the agent to hop in",
    },
  }),
);

/** A character's wording, or the default for none or an unknown id. */
export function characterCopy(id: string): CharacterCopy {
  return CHARACTER_COPY.get(id) ?? DEFAULT_COPY;
}
