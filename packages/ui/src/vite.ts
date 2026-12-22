import babel from "@rolldown/plugin-babel";
import stylex from "@stylexjs/unplugin";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import type { PluginOption } from "vite";

// The Vite plugins every app that renders @ai-leash/ui needs (the desktop
// app, its Storybook, and later the web demo and the mobile app). The package
// ships .tsx source, so each app compiles it with these, together with its
// own code: one StyleX compile and one prefix per app, never a prebuilt ui
// stylesheet next to the app's own.
//
// StyleX compiles our own `stylex.create()` styles only. Astryx itself is
// prebuilt (`@astryxdesign/core/astryx.css`) and never goes through it.
// `classNamePrefix`: StyleX names atomic classes by hashing property+value,
// so with the default "x" prefix our `backgroundColor: "transparent"`
// compiles to the very class Astryx's prebuilt CSS uses for the same
// declaration. Ours is emitted unlayered, so it would lift every Astryx
// element using that class above the `astryx-theme` layer and silently
// undo theme component overrides. A prefix of our own keeps them apart.
//
// React Compiler (via Babel) auto-memoizes components and hooks, so a
// streamed chunk re-renders only the transcript row it changed instead of
// re-rendering (and re-parsing the Markdown of) every message.
export function aiLeashUiPlugins(): PluginOption[] {
  return [
    stylex.vite({ classNamePrefix: "al" }),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
  ];
}
