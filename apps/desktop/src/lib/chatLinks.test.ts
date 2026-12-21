import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { describe, expect, it } from "vitest";
import {
  chatIdsForHandle,
  type InlineChatLink,
  inlineCodeChatLink,
  remarkChatLinks,
  splitChatLinks,
} from "./chatLinks";

const KNOWN = ["eeb700b6-1111-4000-8000-000000000000"];

// Renders `markdown` with the step, drawing a link to a known chat as
// `<mark>` (the chip) and any other as `Markdown` does: its text, or code.
function render(markdown: string): string {
  const components = {
    chatlink: ({ node }: { node?: { properties?: unknown } }) => {
      const link = node?.properties as InlineChatLink;
      const [id] = chatIdsForHandle(link.handle, KNOWN);
      if (id) return createElement("mark", null, id);
      return link.kind === "code"
        ? createElement("code", null, link.text)
        : link.text;
    },
  } as Components;
  return renderToStaticMarkup(
    createElement(
      ReactMarkdown,
      { remarkPlugins: [remarkGfm, remarkChatLinks], components },
      markdown,
    ),
  );
}

const chip = `<mark>${KNOWN[0]}</mark>`;

describe("remarkChatLinks", () => {
  it("draws a bare token as a chip", () => {
    expect(render("Hi. @chat:eeb700b6 is the sub-agent")).toBe(
      `<p>Hi. ${chip} is the sub-agent</p>`,
    );
    expect(render("@chat:eeb700b6")).toBe(`<p>${chip}</p>`);
  });

  it("draws an inline code span that is just the token as a chip", () => {
    expect(render("Hi. `@chat:eeb700b6` is the sub-agent")).toBe(
      `<p>Hi. ${chip} is the sub-agent</p>`,
    );
  });

  it("leaves an unknown handle as written, text or code", () => {
    expect(render("see @chat:abcdef12 and `@chat:abcdef12`")).toBe(
      "<p>see @chat:abcdef12 and <code>@chat:abcdef12</code></p>",
    );
  });

  it("never touches fenced code or a code span with more in it", () => {
    expect(render("```\n@chat:eeb700b6\n```")).toBe(
      "<pre><code>@chat:eeb700b6\n</code></pre>",
    );
    expect(render("run `read_chat @chat:eeb700b6`")).toBe(
      "<p>run <code>read_chat @chat:eeb700b6</code></p>",
    );
  });

  it("keeps trailing punctuation as text", () => {
    expect(render("Look at @chat:eeb700b6.")).toBe(`<p>Look at ${chip}.</p>`);
    expect(render("(see @chat:eeb700b6), then")).toBe(
      `<p>(see ${chip}), then</p>`,
    );
  });

  it("leaves link text alone", () => {
    expect(render("[@chat:eeb700b6](https://example.com)")).toBe(
      '<p><a href="https://example.com">@chat:eeb700b6</a></p>',
    );
  });
});

describe("splitChatLinks", () => {
  it("takes tokens at the start or after whitespace only", () => {
    expect(splitChatLinks("mail@chat:eeb700b6 or @chat:eeb700b6!")).toEqual([
      "mail@chat:eeb700b6 or ",
      { handle: "eeb700b6", text: "@chat:eeb700b6", kind: "text" },
      "!",
    ]);
  });

  it("wants a hex handle of six or more", () => {
    expect(splitChatLinks("@chat:abc12 @chat:project @chat:eeb7zz00")).toEqual([
      "@chat:abc12 @chat:project @chat:eeb7zz00",
    ]);
    expect(splitChatLinks("@chat:eeb700b6's")).toEqual(["@chat:eeb700b6's"]);
  });
});

describe("inlineCodeChatLink", () => {
  it("is a link only for exactly the token", () => {
    expect(inlineCodeChatLink("@chat:eeb700b6")).toEqual({
      handle: "eeb700b6",
      text: "@chat:eeb700b6",
      kind: "code",
    });
    expect(inlineCodeChatLink("@chat:eeb700b6.")).toBeNull();
    expect(inlineCodeChatLink(" @chat:eeb700b6")).toBeNull();
    expect(inlineCodeChatLink("chat:eeb700b6")).toBeNull();
  });
});

describe("chatIdsForHandle", () => {
  it("matches an id's start, any case, and reports every match", () => {
    const ids = ["aaaaaaaa-1", "aaaaaaab-2", "bbbbbbbb-3"];
    expect(chatIdsForHandle("BBBBBB", ids)).toEqual(["bbbbbbbb-3"]);
    expect(chatIdsForHandle("aaaaaa", ids)).toEqual([
      "aaaaaaaa-1",
      "aaaaaaab-2",
    ]);
    expect(chatIdsForHandle("cccccc", ids)).toEqual([]);
  });
});
