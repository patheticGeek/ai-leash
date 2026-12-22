import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent } from "storybook/test";
import { createStaticUiHost, UiHostProvider } from "../host";
import Markdown from "./Markdown";
import { LinkBaseContext } from "./markdownContexts";

const content = `# Heading 1
## Heading 2
### Heading 3

A single newline
stays on its own line.

Paragraph with **bold**, \`inline code\` and a [link](https://example.com).

- one
- two

1. first
2. second

> A blockquote.

\`\`\`ts
const x: number = 1;
\`\`\`

A long code line should scroll inside its block, not stretch the parent:

\`\`\`sh
cargo build --release --target x86_64-unknown-linux-gnu --features "acp,ollama,openai-compatible,claude-code,copilot-cli" --manifest-path src-tauri/Cargo.toml -- --verbose --locked --offline
\`\`\`

And a long unbroken inline token: \`aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\`

| Col A | Col B |
| ----- | ----- |
| 1     | 2     |

---

A rich view in a \`\`\`ui block:

\`\`\`ui
{"type": "stats", "items": [{"label": "Tests", "value": "128", "change": "+4", "tone": "success"}, {"label": "Failures", "value": "0"}]}
\`\`\`
`;

const meta = {
  title: "UI/Markdown",
  component: Markdown,
  args: { content },
  decorators: [
    (Story) => (
      <VStack width={512}>
        <Story />
      </VStack>
    ),
  ],
} satisfies Meta<typeof Markdown>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

// A Markdown file in the file viewer's Preview: soft-wrapped lines join up.
export const Document: Story = {
  args: {
    isDocument: true,
    content: `# Spec

This paragraph is soft-wrapped at eighty columns, the way a doc in a repo
usually is, and renders as one paragraph rather than one line per line.

- A list item that also wraps onto
  a second line.
`,
  },
};

// Code blocks highlight with the editor's parsers (`codeHighlight.ts`),
// so languages Astryx's own grammars never knew read the same as in the
// editor.
export const CodeLanguages: Story = {
  args: {
    content: `\`\`\`tsx
export function Hello({ name }: { name: string }) {
  return <p className="hi">Hello, {name}!</p>; // greet
}
\`\`\`

\`\`\`python
def fib(n: int) -> int:
    """Fibonacci."""
    return n if n < 2 else fib(n - 1) + fib(n - 2)
\`\`\`

\`\`\`haskell
main :: IO ()
main = putStrLn "hello" -- a comment
\`\`\`

\`\`\`nix
{ pkgs ? import <nixpkgs> {} }:
pkgs.mkShell { buildInputs = [ pkgs.nodejs ]; }
\`\`\`

\`\`\`yml
on: [push]
jobs:
  test: { runs-on: ubuntu-latest }
\`\`\`
`,
  },
};

// What a click asks of the app goes through the `UiHost`: a link to the
// host's `openLink` (with the surface's `LinkBaseContext` folder), which
// here says it handled it, and a code block's Copy to its `copyText`.
const openLink = fn((_href: string, _base: string | null) => true);
const copyText = fn(async (_text: string) => {});
const spyHost = createStaticUiHost({ openLink, copyText });

export const UsesTheHost: Story = {
  args: {
    content: `See [the spec](spec.md).

\`\`\`sh
pnpm test
\`\`\`
`,
  },
  decorators: [
    (Story) => (
      <UiHostProvider host={spyHost}>
        <LinkBaseContext.Provider value="/repo/docs">
          <Story />
        </LinkBaseContext.Provider>
      </UiHostProvider>
    ),
  ],
  play: async ({ canvas }) => {
    openLink.mockClear();
    copyText.mockClear();
    // Keyboard first: Tab reaches the link, Enter follows it.
    await userEvent.tab();
    const link = canvas.getByRole("link", { name: "the spec" });
    await expect(link).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(openLink).toHaveBeenCalledWith("spec.md", "/repo/docs");
    await userEvent.click(canvas.getByRole("button", { name: "Copy" }));
    await expect(copyText).toHaveBeenCalledWith("pnpm test");
  },
};
