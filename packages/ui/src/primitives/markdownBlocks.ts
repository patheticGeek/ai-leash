import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

// A reply that streams is drawn block by block (`Markdown`), so that a chunk
// only parses and draws what it can still change: the last block.

const parser = unified().use(remarkParse).use(remarkGfm);

type Root = ReturnType<typeof parser.parse>;
type Node = Root | Root["children"][number];

/** Whether something in `node` is read from elsewhere in the text: a link
 * reference or a footnote, which a block drawn alone wouldn't find. */
function hasDefinitions(node: Node): boolean {
  if (node.type === "definition" || node.type === "footnoteDefinition") {
    return true;
  }
  return "children" in node && node.children.some(hasDefinitions);
}

/**
 * Splits a growing Markdown text into its top-level blocks, to be given each
 * longer version of it in turn. A block that another has started after, on a
 * complete line, can't change any more: only the text after those is parsed
 * again. One block, the whole text, once it has definitions.
 */
export function createBlockSplitter(): (content: string) => string[] {
  let done: string[] = [];
  /** What `done` was cut from: the start of the text, up to the last block. */
  let doneText = "";
  let isWhole = false;

  return (content) => {
    if (!content.startsWith(doneText)) {
      done = [];
      doneText = "";
      isWhole = false;
    }
    if (isWhole) return [content];
    const rest = content.slice(doneText.length);
    const { children } = parser.parse(rest);
    if (children.some(hasDefinitions)) {
      isWhole = true;
      done = [];
      doneText = "";
      return [content];
    }
    // Where each block's first line begins, for those whose first line is
    // complete: what's still being typed may turn out to belong to the block
    // before it ("2" after a list, then "2. next").
    const starts: number[] = [];
    for (const child of children.slice(1)) {
      const offset = child.position?.start.offset;
      if (offset === undefined || rest.indexOf("\n", offset) === -1) break;
      starts.push(rest.lastIndexOf("\n", offset) + 1);
    }
    let from = 0;
    for (const start of starts) {
      done = [...done, rest.slice(from, start)];
      from = start;
    }
    doneText += rest.slice(0, from);
    return [...done, rest.slice(from)];
  };
}
