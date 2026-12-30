// Whether this browser's scrollbars take up room (Windows, most of Linux)
// rather than lie over the content: `scrollbars.css` restyles only those.

export function markClassicScrollbars(page: Document): void {
  const probe = page.createElement("div");
  probe.style.cssText =
    "position:absolute;visibility:hidden;width:50px;height:50px;overflow:scroll";
  page.body.append(probe);
  const takesRoom = probe.offsetWidth > probe.clientWidth;
  probe.remove();
  page.documentElement.toggleAttribute("data-classic-scrollbars", takesRoom);
}
