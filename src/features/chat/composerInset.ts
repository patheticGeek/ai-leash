// The CSS custom property a chat's transcript element carries with the
// floating composer's height — set by `ChatPanel` from the composer's
// measurements, read by `ChatEntryList` for its bottom padding and its
// scroll-to-bottom button. A variable rather than a prop, so a composer
// resize doesn't re-render the transcript.
export const COMPOSER_INSET_VAR = "--al-composer-inset";

// The inset as a CSS value: none where no composer floats over the list.
export const COMPOSER_INSET = `var(${COMPOSER_INSET_VAR}, 0)`;
