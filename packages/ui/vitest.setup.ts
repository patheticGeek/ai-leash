import { setProjectAnnotations } from "@storybook/react-vite";
import * as preview from "./.storybook/preview";
import "./src/testing/happyDom";

// Stories under test get the same decorators as in Storybook (the Astryx
// `Theme` and `LayerProvider`), so a play function sees what the canvas shows.
setProjectAnnotations([preview]);

// happy-dom lays nothing out, so every element is 0 tall. A virtualized list
// (`useVirtualRows`) then has no view to fill and renders no rows; its
// scroll container (the transcript) gets a screen's height instead.
Object.defineProperty(HTMLElement.prototype, "clientHeight", {
  configurable: true,
  get(this: HTMLElement) {
    return this.getAttribute("aria-label") === "Transcript"
      ? window.innerHeight
      : 0;
  },
});

// Cancelling an animation rejects its `finished` promise, which the Web
// Animations spec marks as handled; happy-dom doesn't, so every cancelled
// `useAnimator` motion would count as an unhandled rejection.
const cancel = Animation.prototype.cancel;
Animation.prototype.cancel = function (this: Animation) {
  this.finished.catch(() => {});
  cancel.call(this);
};
