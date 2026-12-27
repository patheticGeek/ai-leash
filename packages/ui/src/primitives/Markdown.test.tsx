import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { createStaticUiHost } from "../host";
import { UiRoot } from "../shell";
import Markdown from "./Markdown";

const reply = `## Findings

Two things are **slow**:
the cart and the total.

1. the cart

2. the total, in \`total()\`

\`\`\`
for (const item of items) {

  sum += item.price;
}
\`\`\`

> Measured twice.

| step | ms |
| - | - |
| cart | 40 |

See [the docs][d].

[d]: https://example.com
`;

afterEach(() => {
  vi.unstubAllGlobals();
});

/** What the page holds after each of `contents` in turn, without React's ids
 * and the line breaks between blocks, which don't show. */
async function drawn(contents: string[], isStreaming: boolean) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = createStaticUiHost();
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  for (const content of contents) {
    await act(async () => {
      root.render(
        <UiRoot host={host}>
          <Markdown content={content} isStreaming={isStreaming} />
        </UiRoot>,
      );
    });
  }
  const html = page.innerHTML
    .replace(/>\s+</g, "><")
    .replace(/(id|aria-[a-z]+)="[^"]*"/g, "")
    .replace(/_r_[a-z0-9]+_/g, "");
  await act(async () => root.unmount());
  page.remove();
  return html;
}

it("draws a reply that streamed in as it draws the whole of it", async () => {
  const steps = [];
  for (let end = 7; end < reply.length; end += 7) {
    steps.push(reply.slice(0, end));
  }
  // Before the definition and after it, which makes it one block again.
  for (const text of [reply.slice(0, reply.indexOf("See")), reply]) {
    const streamed = await drawn(
      [...steps.filter((s) => s.length < text.length), text],
      true,
    );
    expect(streamed).toBe(await drawn([text], false));
  }
});
