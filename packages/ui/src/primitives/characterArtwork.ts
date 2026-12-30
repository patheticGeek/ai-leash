import cinnamoroll from "@ai-leash/theme/characters/cinnamoroll.png";
import helloKitty from "@ai-leash/theme/characters/hello-kitty.png";
import keroppi from "@ai-leash/theme/characters/keroppi.png";
import kuromi from "@ai-leash/theme/characters/kuromi.png";
import myMelody from "@ai-leash/theme/characters/my-melody.png";
import pochacco from "@ai-leash/theme/characters/pochacco.png";
import pompompurin from "@ai-leash/theme/characters/pompompurin.png";

/**
 * Each Sanrio character theme's bundled prototype artwork, by its id
 * (`CHARACTERS` in `@ai-leash/core/workspace`): what the desktop shows unless
 * the user added their own image, and all the phone shows.
 */
export const CHARACTER_ARTWORK: Readonly<Record<string, string>> = {
  "hello-kitty": helloKitty,
  "my-melody": myMelody,
  kuromi,
  cinnamoroll,
  pompompurin,
  pochacco,
  keroppi,
};
