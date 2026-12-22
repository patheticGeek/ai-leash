// The script opens the palette and asks for permission, and those views take
// the focus, as they should in the app. In a frame that would pull it out of
// whatever the visitor is typing in on the page around it, so while the
// focus is out there, nothing in here may ask for it. Once they click or tab
// into the frame, everything focuses as usual.

export function leaveFocusToParent(self: Window & typeof globalThis): void {
  if (self.parent === self) return;
  const isElsewhere = () => !self.document.hasFocus();

  const { focus } = self.HTMLElement.prototype;
  self.HTMLElement.prototype.focus = function (options) {
    if (!isElsewhere()) focus.call(this, options);
  };

  // The browser focuses a dialog it opens by itself, unless it's inert.
  const { showModal } = self.HTMLDialogElement.prototype;
  self.HTMLDialogElement.prototype.showModal = function () {
    if (!isElsewhere() || this.inert) return showModal.call(this);
    this.inert = true;
    try {
      showModal.call(this);
    } finally {
      this.inert = false;
    }
  };
}
