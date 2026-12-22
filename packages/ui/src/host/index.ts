// `@ai-leash/ui/host`: the `UiHost` context (docs/plans/ui-package.md,
// decision 3), the one place ui will read what isn't data from the app it
// runs in: opening a link or a path, the clipboard, file URLs, the
// preferences a view honours, the clock. Until it exists, the views that
// need one of those take it as a prop (listed in this package's AGENTS.md),
// and this entry exports nothing.
export {};
