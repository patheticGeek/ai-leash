// What `@ai-leash/ui`'s own tests set up for happy-dom, which lays nothing
// out: the transcript gets a screen's height, so its virtual list has a view
// to fill, and a cancelled animation isn't an unhandled rejection.
Object.defineProperty(HTMLElement.prototype, "clientHeight", {
  configurable: true,
  get(this: HTMLElement) {
    return this.getAttribute("aria-label") === "Transcript"
      ? window.innerHeight
      : 0;
  },
});

const cancel = Animation.prototype.cancel;
Animation.prototype.cancel = function (this: Animation) {
  this.finished.catch(() => {});
  cancel.call(this);
};
