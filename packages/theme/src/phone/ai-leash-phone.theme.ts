// The phone's theme: the ai-leash theme with a phone's sizes and type, and
// nothing else (no colour of its own). The desktop's sizes are for a mouse:
// 14px text, 12px details, 36px controls. A phone is read further from the
// eye and used with a thumb.
//
// It's its own theme rather than the `adaptations` of ai-leash, which follow
// the screen's width or a coarse pointer and would also change a narrow
// desktop window or a laptop with a touch screen.
//
// After a change, from packages/theme:
//   pnpm exec astryx theme build src/phone/ai-leash-phone.theme.ts
// The sizes and what they're for: docs/design-guide.md, "On the phone".
import { defineTheme } from "@astryxdesign/core/theme";
import { aiLeashTheme } from "../../themes/ai-leash/ai-leash.theme";

const small = { fontSize: "var(--font-size-sm)" };

const tokens = {
  // Second lines and times 13/18, everything read 16/24, titles 18/24,
  // one question on a screen 24/32.
  "--font-size-sm": "0.8125rem",
  "--font-size-base": "1rem",
  "--font-size-lg": "1.125rem",
  "--text-supporting-leading": "1.3847",
  "--text-body-leading": "1.5",
  "--text-label-leading": "1.5",
  "--text-large-leading": "1.3333",
  "--text-large-weight": "var(--font-weight-medium)",
  "--text-heading-1-size": "1.5rem",
  "--text-heading-1-leading": "1.3333",
  "--text-heading-1-weight": "var(--font-weight-medium)",
  "--text-heading-2-size": "var(--font-size-lg)",
  "--text-heading-2-leading": "1.3333",
  "--text-heading-3-leading": "1.3333",
  "--text-heading-3-weight": "var(--font-weight-semibold)",
  "--text-heading-4-leading": "1.5",
  "--text-heading-4-weight": "var(--font-weight-semibold)",
  "--text-code-size": "0.8125rem",
  "--text-code-leading": "1.5385",
  // A control is a finger wide. `sm` is what sits in a line of something else
  // (a reply's Copy, a code block's): it's as small as that line, and Astryx
  // grows its touch area past what's drawn.
  "--size-element-sm": "32px",
  "--size-element-md": "48px",
  "--size-element-lg": "48px",
  "--radius-inner": "8px",
  "--radius-element": "12px",
  "--radius-container": "16px",
} as const;

export const aiLeashPhoneTheme = defineTheme({
  extends: aiLeashTheme,
  name: "ai-leash-phone",
  tokens,
  // The theme it's built on has a type scale of its own for a touch screen,
  // which would win over the root's on every phone.
  adaptations: {
    rules: [
      {
        when: { pointer: "coarse", width: { below: "lg" } },
        value: { tokens },
      },
    ],
  },
  components: {
    button: {
      base: { borderRadius: "var(--radius-full)" },
      "size:sm": small,
    },
    "bottom-sheet": {
      base: {
        // Its body paints this one.
        "--color-background-surface": "var(--color-background-card)",
        borderStartStartRadius: "24px",
        borderStartEndRadius: "24px",
      },
    },
    // Over the sheet's title, which stays while its rows scroll.
    "bottom-sheet-handle": { base: { zIndex: "2" } },
    // Words in a line, not something to press.
    token: { base: { height: "24px", fontSize: "var(--font-size-sm)" } },
    // A row's name, as every other row's.
    "switch-label": { base: { fontWeight: "var(--font-weight-normal)" } },
    // An agent's text starts 16px from the screen's edge, as every row does:
    // the room a desktop leaves beside it is a word a line here.
    "chat-message-list": { base: { "--turn-inset": "0px" } },
    "chat-message-bubble": { "variant:ghost": { paddingInline: "0px" } },
    "code-block": { base: { borderRadius: "12px" } },
    "code-block-header": { base: { minHeight: "40px" } },
    tab: { base: { fontSize: "0.9375rem" } },
    badge: { base: { fontSize: "var(--font-size-sm)" } },
    "text-input": { "size:sm": small },
    "text-area": { "size:sm": small },
    selector: { "size:sm": small },
    "segmented-control": {
      "size:sm": { "--text-label-size": "var(--font-size-sm)" },
    },
    "side-nav-item": { base: { fontSize: "var(--font-size-base)" } },
  },
});
