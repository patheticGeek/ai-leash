// Runs in every page and frame of the Browser tab, in a world of its own: the
// page can't see it or call `aiLeash`, which `mod.rs` listens to. It says what
// a picture of the page doesn't: the title, the pointer's shape, what was
// copied, links it can't open. It also draws a `<select>`'s menu in the page.
(() => {
  const say = (kind, value) => globalThis.aiLeash?.(JSON.stringify([kind, value]));

  // The title, whenever it changes.
  if (window === window.top) {
    let title;
    const tell = () => {
      if (document.title === title) return;
      title = document.title;
      say("title", title);
    };
    new MutationObserver(tell).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    tell();
  }

  // A link the browser has no use for: to another file, or for another app. The
  // page's own handlers have had it by now.
  addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const [target] = event.composedPath();
    const link = target instanceof Element && target.closest("a[href]");
    if (link && !/^(https?|javascript|about|blob|data):/i.test(link.href)) {
      say("link", link.href);
    }
  });

  // The pointer's shape. "auto" is the browser's to work out: over text it's
  // the text cursor.
  function isOverText({ clientX: x, clientY: y }, target) {
    if (getComputedStyle(target).userSelect === "none") return false;
    const range = document.caretRangeFromPoint(x, y);
    if (range?.startContainer.nodeType !== Node.TEXT_NODE) return false;
    range.selectNodeContents(range.startContainer);
    return [...range.getClientRects()].some(
      (box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom,
    );
  }
  let cursor = "";
  function follow(event) {
    const target = event.composedPath()[0];
    if (!(target instanceof Element)) return;
    // After the pictures a page may name for it, there's always a plain one.
    let next = getComputedStyle(target).cursor.split(",").at(-1).trim();
    if (next === "auto") next = isOverText(event, target) ? "text" : "default";
    if (next === cursor) return;
    cursor = next;
    say("cursor", cursor);
  }
  addEventListener("mousemove", follow, { capture: true, passive: true });
  // It may come back from a frame, which says its own.
  document.addEventListener("mouseleave", () => {
    cursor = "";
  });

  // What was copied: what the page put on the clipboard, or the selection.
  function selected() {
    const { activeElement: field } = document;
    const { value, selectionStart, selectionEnd } = field ?? {};
    if (typeof value === "string" && typeof selectionStart === "number") {
      return value.slice(selectionStart, selectionEnd);
    }
    return String(getSelection());
  }
  function copied(event) {
    const text = event.defaultPrevented
      ? event.clipboardData?.getData("text/plain")
      : selected();
    if (text) say("copied", text);
  }
  addEventListener("copy", copied);
  addEventListener("cut", copied);
  // `navigator.clipboard`, from `clipboard.js`.
  document.addEventListener("ai-leash-copied", ({ detail }) => {
    if (typeof detail === "string" && detail) say("copied", detail);
  });

  // A `<select>` opens a window of the system's, which isn't in the picture.
  // Chromium can draw it in the page instead (`appearance: base-select`): from
  // just before it opens until it has closed, in the size it had.
  const OPEN = "data-ai-leash-open";
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(
    `select[${OPEN}], select[${OPEN}]::picker(select) { appearance: base-select !important; }`,
  );
  function drawInPage(select) {
    if (select.multiple || select.size > 1 || select.disabled) return;
    if (select.hasAttribute(OPEN)) return;
    const { adoptedStyleSheets: sheets } = select.getRootNode();
    if (!sheets.includes(sheet)) sheets.push(sheet);
    const style = select.getAttribute("style");
    const { offsetWidth, offsetHeight } = select;
    select.style.setProperty("box-sizing", "border-box", "important");
    select.style.setProperty("width", `${offsetWidth}px`, "important");
    select.style.setProperty("height", `${offsetHeight}px`, "important");
    select.style.setProperty("min-height", "0", "important");
    select.setAttribute(OPEN, "");
    function restore() {
      if (select.isConnected && select.matches(":open")) {
        requestAnimationFrame(restore);
        return;
      }
      select.removeAttribute(OPEN);
      if (style === null) select.removeAttribute("style");
      else select.setAttribute("style", style);
    }
    // It opens once this event has been dealt with.
    requestAnimationFrame(() => requestAnimationFrame(restore));
  }
  const selectOf = (event) => {
    const target = event.composedPath()[0];
    return target instanceof Element ? target.closest("select") : null;
  };
  if (CSS.supports("appearance", "base-select")) {
    const isMac = navigator.platform.startsWith("Mac");
    addEventListener(
      "mousedown",
      (event) => {
        const select = event.button === 0 && selectOf(event);
        if (select) drawInPage(select);
      },
      true,
    );
    addEventListener(
      "keydown",
      (event) => {
        const isArrow = event.key === "ArrowDown" || event.key === "ArrowUp";
        const opens = event.key === " " || (isArrow && (event.altKey || isMac));
        const select = opens && selectOf(event);
        if (select) drawInPage(select);
      },
      true,
    );
  }
})();
