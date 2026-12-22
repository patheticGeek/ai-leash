// `@ai-leash/ui/host`: the `UiHost` context (docs/plans/ui-package.md,
// decision 3), the one place ui reads what isn't data from the app it runs
// in: opening a link, a path or a URL, the clipboard, file URLs, crash
// reports, the clock. See this package's AGENTS.md, "UiHost".

export { UiHostProvider } from "./UiHostProvider";
export type { UiHost } from "./uiHost";
export { createStaticUiHost, useUiHost } from "./uiHost";
