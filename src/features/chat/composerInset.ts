// The CSS custom property a chat's transcript element carries with the
// floating composer's height — set by `ChatPanel` from the composer's
// measurements, read by `ChatEntryList`'s styles (which spell the name out:
// StyleX can't resolve an imported constant) for its bottom padding and its
// scroll-to-bottom button. A variable rather than a prop, so a composer
// resize doesn't re-render the transcript.
export const COMPOSER_INSET_VAR = "--al-composer-inset";
