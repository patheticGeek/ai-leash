// What an agent's tools do to one element of a page (`agent.rs`), called with
// the element, or a piece of text, as `this`. It runs in a world of its own:
// the page can't see it, or stand in its way with functions of its own.
//
// Each gives what was found, or `{ why }` when it can't be done (yet).
async function act(what, ...args) {
  const element = this.nodeType === Node.ELEMENT_NODE ? this : this.parentElement;
  if (!this.isConnected || !element) return { why: "it isn't on the page any more" };
  const frame = () => new Promise(requestAnimationFrame);

  function boxes() {
    if (this === element) return [...element.getClientRects()];
    const range = document.createRange();
    range.selectNodeContents(this);
    return [...range.getClientRects()];
  }
  const boxesOf = boxes.bind(this);
  const inView = (box) => {
    const left = Math.max(box.left, 0);
    const top = Math.max(box.top, 0);
    const right = Math.min(box.right, innerWidth);
    const bottom = Math.min(box.bottom, innerHeight);
    return { left, top, width: right - left, height: bottom - top };
  };
  const hasArea = (box) => box.width > 0 && box.height > 0;

  // As a person would put it: `<div class="veil">`.
  const describe = (node) => {
    const name = node.id ? ` id="${node.id}"` : node.className && ` class="${node.className}"`;
    return `<${node.localName}${typeof name === "string" ? name : ""}>`;
  };

  // The checks before a click are Playwright's: it's visible, holds still, is
  // enabled, and nothing covers it.
  async function reach() {
    // Until the first picture the browser drops what's done to the page.
    while (performance.getEntriesByType("paint").length === 0) await frame();
    element.scrollIntoViewIfNeeded();
    const place = () => JSON.stringify(boxesOf());
    let before = place();
    for (;;) {
      await frame();
      const now = place();
      if (now === before) break;
      before = now;
    }
    const isShown = getComputedStyle(element).visibility === "visible";
    if (!isShown || !boxesOf().some(hasArea)) return { why: "it isn't visible" };
    const box = boxesOf().map(inView).find(hasArea);
    if (!box) return { why: "it can't be scrolled into view" };
    return { box, x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }

  const isDisabled = () => element.matches(":disabled") || element.ariaDisabled === "true";

  async function point() {
    const found = await reach();
    if (found.why) return found;
    if (isDisabled()) return { why: "it's disabled" };
    let hit = document.elementFromPoint(found.x, found.y);
    while (hit?.shadowRoot) {
      const inner = hit.shadowRoot.elementFromPoint(found.x, found.y);
      if (!inner || inner === hit) break;
      hit = inner;
    }
    const isIts = () => {
      for (let node = hit; node; node = node.assignedSlot ?? node.parentElement ?? node.getRootNode().host) {
        if (node === element || node.control === element) return true;
      }
      return false;
    };
    if (hit && !isIts()) return { why: `${describe(hit)} covers it` };
    return found;
  }

  function changed(target) {
    target.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    target.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // Ready for text: focused, and with what's there selected when it's to be
  // replaced. A field with a picker takes its value whole.
  const PICKED = ["color", "date", "datetime-local", "month", "range", "time", "week"];
  const UNTYPED = ["button", "checkbox", "file", "hidden", "image", "radio", "reset", "submit"];
  async function field(text) {
    const found = await reach();
    if (found.why) return found;
    const target = element.control ?? element;
    const isInput = target instanceof HTMLInputElement;
    const isText = target instanceof HTMLTextAreaElement || isInput;
    if (!(isText || target.isContentEditable) || (isInput && UNTYPED.includes(target.type))) {
      return { wrong: "It isn't a field that takes text." };
    }
    if (isDisabled()) return { why: "it's disabled" };
    if (target.readOnly) return { why: "it's read-only" };
    target.focus();
    if (isInput && PICKED.includes(target.type) && text !== null) {
      const before = target.value;
      target.value = text;
      if (target.value !== text) {
        target.value = before;
        return { wrong: `A field of type ${target.type} doesn't take that value.` };
      }
      changed(target);
      return { ...found, isDone: true };
    }
    if (text !== null) {
      if (isText) target.select();
      else getSelection().selectAllChildren(target);
    }
    return found;
  }

  async function choose(values) {
    const select = element.control ?? element;
    if (!(select instanceof HTMLSelectElement)) {
      return { wrong: "It isn't a dropdown (<select>). Click it, then click the option." };
    }
    if (isDisabled()) return { why: "it's disabled" };
    const options = [...select.options];
    const label = (option) => option.label.replace(/\s+/g, " ").trim();
    const picked = values.map((value) =>
      options.find((option) => option.value === value || label(option) === value),
    );
    if (picked.includes(undefined)) {
      const missing = values[picked.indexOf(undefined)];
      return { why: `it has no option ${JSON.stringify(missing)}, only: ${options.map(label).join(", ")}` };
    }
    if (picked.length > 1 && !select.multiple) return { wrong: "It takes only one option." };
    select.focus();
    if (select.multiple) for (const option of options) option.selected = picked.includes(option);
    else select.selectedIndex = options.indexOf(picked[0]);
    changed(select);
    const box = boxesOf().map(inView).find(hasArea);
    return box ? { box, x: box.left + box.width / 2, y: box.top + box.height / 2 } : {};
  }

  return { reach, point, field, choose }[what](...args);
}
