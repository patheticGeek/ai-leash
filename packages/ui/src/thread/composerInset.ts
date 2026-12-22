// The CSS custom property an element around a transcript carries with the
// height of the composer floating over it: set by whoever measures the
// composer, read by `ThreadTranscript`'s styles (which spell the name out:
// StyleX can't resolve an imported constant) for its bottom padding and its
// scroll-to-bottom button. A variable rather than a prop, so a composer
// resize doesn't re-render the transcript.
export const COMPOSER_INSET_VAR = "--al-composer-inset";
