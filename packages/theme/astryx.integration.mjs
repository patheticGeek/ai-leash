// Makes this package an Astryx integration whose one theme, ai-leash, apps
// add with `pnpm exec astryx theme add ai-leash --package @ai-leash/theme`.
// The theme root is the editor's app copy (src/themes/<theme>/: descriptor,
// source, built module and stylesheets), which `astryx experimental theme
// editor` rewrites from themes/<theme>/ after every change.
export default {
  themes: "./src/themes",
};
