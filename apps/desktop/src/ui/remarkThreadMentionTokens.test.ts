// `remarkThreadMentionTokens` (in @ai-leash/core) through react-markdown, the
// way `ui/Markdown.tsx` runs it: what a reply's `@thread:<handle>` tokens draw
// as.
import {
  remarkThreadMentionTokens,
  type ThreadMentionToken,
  threadIdsForHandle,
} from "@ai-leash/core/text";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { describe, expect, it } from "vitest";

const KNOWN = ["eeb700b6-1111-4000-8000-000000000000"];

// Renders `markdown` with the step, drawing a link to a known thread as
// `<mark>` (the chip) and any other as `Markdown` does: its text, or code.
function render(markdown: string): string {
  const components = {
    threadmentiontoken: ({ node }: { node?: { properties?: unknown } }) => {
      const link = node?.properties as ThreadMentionToken;
      const [id] = threadIdsForHandle(link.handle, KNOWN);
      if (id) return createElement("mark", null, id);
      return link.kind === "code"
        ? createElement("code", null, link.text)
        : link.text;
    },
  } as Components;
  return renderToStaticMarkup(
    createElement(
      ReactMarkdown,
      { remarkPlugins: [remarkGfm, remarkThreadMentionTokens], components },
      markdown,
    ),
  );
}

const chip = `<mark>${KNOWN[0]}</mark>`;

describe("remarkThreadMentionTokens", () => {
  it("draws a bare token as a chip", () => {
    expect(render("Hi. @thread:eeb700b6 is the sub-agent")).toBe(
      `<p>Hi. ${chip} is the sub-agent</p>`,
    );
    expect(render("@thread:eeb700b6")).toBe(`<p>${chip}</p>`);
  });

  it("still draws an older reply's @chat: token as a chip", () => {
    expect(render("Hi. @chat:eeb700b6 is the sub-agent")).toBe(
      `<p>Hi. ${chip} is the sub-agent</p>`,
    );
  });

  it("draws an inline code span that is just the token as a chip", () => {
    expect(render("Hi. `@thread:eeb700b6` is the sub-agent")).toBe(
      `<p>Hi. ${chip} is the sub-agent</p>`,
    );
  });

  it("leaves an unknown handle as written, text or code", () => {
    expect(render("see @thread:abcdef12 and `@thread:abcdef12`")).toBe(
      "<p>see @thread:abcdef12 and <code>@thread:abcdef12</code></p>",
    );
  });

  it("never touches fenced code or a code span with more in it", () => {
    expect(render("```\n@thread:eeb700b6\n```")).toBe(
      "<pre><code>@thread:eeb700b6\n</code></pre>",
    );
    expect(render("run `read_thread @thread:eeb700b6`")).toBe(
      "<p>run <code>read_thread @thread:eeb700b6</code></p>",
    );
  });

  it("keeps trailing punctuation as text", () => {
    expect(render("Look at @thread:eeb700b6.")).toBe(`<p>Look at ${chip}.</p>`);
    expect(render("(see @thread:eeb700b6), then")).toBe(
      `<p>(see ${chip}), then</p>`,
    );
  });

  it("leaves link text alone", () => {
    expect(render("[@thread:eeb700b6](https://example.com)")).toBe(
      '<p><a href="https://example.com">@thread:eeb700b6</a></p>',
    );
  });
});
