// Runs in the page's own world, before its scripts. What a page's Copy button
// writes goes to the clipboard of the browser behind the tab, which nobody
// sees: this passes it on to `page.js`. A page could say so without a click,
// so `mod.rs` only listens right after one.
(() => {
  const clipboard = globalThis.Clipboard?.prototype;
  if (!clipboard) return;
  const { write, writeText } = clipboard;
  const tell = (detail) =>
    document.dispatchEvent(new CustomEvent("ai-leash-copied", { detail }));
  clipboard.writeText = async function (text) {
    await writeText.call(this, text);
    tell(String(text));
  };
  clipboard.write = async function (items) {
    await write.call(this, items);
    for (const item of items) {
      if (!item.types.includes("text/plain")) continue;
      tell(await (await item.getType("text/plain")).text());
      return;
    }
  };
})();
