// Selects `text` where `root` shows it, as a drag over it would; the
// transcript's own Quote buttons then come up over it. Returns the way to
// clear it.
export function selectText(root: HTMLElement, text: string): () => void {
  const selection = root.ownerDocument.getSelection();
  const range = rangeOf(root, text);
  if (!selection || !range) return () => {};
  selection.removeAllRanges();
  selection.addRange(range);
  return () => selection.removeAllRanges();
}

// The last place `text` stands under `root`, whatever elements it runs over.
function rangeOf(root: HTMLElement, text: string): Range | null {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: { node: Text; start: number }[] = [];
  let all = "";
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    nodes.push({ node, start: all.length });
    all += node.data;
  }
  const from = all.lastIndexOf(text);
  if (from < 0) return null;
  const range = doc.createRange();
  const place = (at: number) => {
    const found = nodes.findLast((n) => n.start <= at);
    return found ? { node: found.node, offset: at - found.start } : null;
  };
  const start = place(from);
  const end = place(from + text.length - 1);
  if (!start || !end) return null;
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset + 1);
  return range;
}
