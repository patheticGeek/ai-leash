import { colorVars } from "@astryxdesign/core/theme/tokens.stylex";

// The terminal looks like the Astryx code block (the ide template's
// borderless drawer `CodeBlock`): the theme's code background and primary
// text, and the 16 ANSI colours from the same syntax palette as code blocks
// and the editor, so a test run's red and green, or a prompt's blue, match
// the code next to it. Bright variants share the base colour; the palette has
// one shade per hue. The syntax tokens are theme CSS variables without a
// StyleX export, hence the plain `var()`.
const syntax = (name: string) => `var(--color-syntax-${name})`;
const BACKGROUND = syntax("background");
const FOREGROUND = colorVars["--color-text-primary"];

const COLORS = {
  background: BACKGROUND,
  foreground: FOREGROUND,
  cursor: FOREGROUND,
  cursorAccent: BACKGROUND,
  selectionBackground: colorVars["--color-accent-muted"],
  black: colorVars["--color-background-card"],
  red: syntax("tag"),
  green: syntax("string"),
  yellow: syntax("attribute"),
  blue: syntax("function"),
  magenta: syntax("keyword"),
  cyan: syntax("property"),
  white: syntax("variable"),
  brightBlack: colorVars["--color-text-disabled"],
  brightRed: syntax("tag"),
  brightGreen: syntax("string"),
  brightYellow: syntax("attribute"),
  brightBlue: syntax("function"),
  brightMagenta: syntax("keyword"),
  brightCyan: syntax("property"),
  brightWhite: FOREGROUND,
};

// An xterm `ITheme`, without the dependency on xterm.
export type TerminalColors = Record<keyof typeof COLORS, string>;

/** The code font and size where `host` is, as an xterm takes them: it
 * measures them itself, which it can't with a CSS variable. */
export function terminalFont(host: HTMLElement): {
  fontFamily?: string;
  fontSize?: number;
} {
  const probe = document.createElement("span");
  probe.style.fontFamily = "var(--al-font-mono)";
  probe.style.fontSize = "var(--al-code-size)";
  host.appendChild(probe);
  const { fontFamily, fontSize } = getComputedStyle(probe);
  probe.remove();
  const size = Number.parseFloat(fontSize);
  return {
    ...(fontFamily && { fontFamily }),
    ...(size > 0 && { fontSize: size }),
  };
}

// xterm.js takes concrete colours, not CSS, so the tokens are resolved
// through a probe element inside `host` (the theme's values are
// `light-dark(...)`, which only a computed style resolves).
export function terminalColors(host: HTMLElement): TerminalColors {
  const probe = document.createElement("span");
  host.appendChild(probe);
  const resolved = Object.fromEntries(
    Object.entries(COLORS).map(([name, value]) => {
      probe.style.color = value;
      return [name, getComputedStyle(probe).color];
    }),
  ) as TerminalColors;
  probe.remove();
  return resolved;
}
