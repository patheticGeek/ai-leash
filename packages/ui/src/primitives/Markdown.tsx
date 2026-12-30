import {
  type InlineMention,
  type InlineTabMention,
  type InlineThreadMention,
  isInlineTabMention,
  isInlineThreadMention,
  remarkThreadMentionTokens,
  splitInlineMentions,
  type ThreadMentionToken,
} from "@ai-leash/core/text";
import { ChatTokenizedText } from "@astryxdesign/core/Chat";
import { HStack } from "@astryxdesign/core/HStack";
import { IconButton } from "@astryxdesign/core/IconButton";
import {
  colorVars,
  fontWeightVars,
  radiusVars,
  spacingVars,
  typographyVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { Check, Copy, Play } from "lucide-react";
import {
  type ComponentProps,
  createContext,
  isValidElement,
  memo,
  type ReactNode,
  useContext,
  useMemo,
  useState,
} from "react";
import ReactMarkdown, {
  type Components,
  defaultUrlTransform,
} from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { useUiHost } from "../host/uiHost";
import { CodeBlock as HighlightedCode } from "./CodeBlock";
import {
  MarkdownSourceContext,
  type SourcePosition,
  useHtmlCodeBlock,
} from "./HtmlCodeBlock";
import { createBlockSplitter } from "./markdownBlocks";
import {
  LinkBaseContext,
  MentionBadgeContext,
  RunCommandContext,
  TabMentionBadgeContext,
  ThreadMentionBadgeContext,
  ThreadMentionTokenContext,
} from "./markdownContexts";
import UiBlock from "./UiBlock";
import { useCopyToClipboard } from "./useCopyToClipboard";

// Flattens a rendered node back to the source text it came from.
function nodeText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return nodeText(node.props.children);
  }
  return "";
}

// The message being rendered, for a ```ui block to tell whether its closing
// fence has arrived yet (react-markdown runs an unclosed fence to the end).
const SourceContext = createContext<{ content: string; isStreaming: boolean }>({
  content: "",
  isStreaming: false,
});

// The fence's language, off react-markdown's `language-*` class on `<code>`.
function languageOf(children: ReactNode): string | undefined {
  const className = isValidElement<{ className?: string }>(children)
    ? children.props.className
    : undefined;
  return /language-(\S+)/.exec(className ?? "")?.[1];
}

const SHELL_LANGUAGES = new Set(["bash", "sh", "shell", "zsh"]);

// Block spacing: a gap below each block (paragraphs, lists, code, quotes,
// tables), none after the last one, not counting the popovers that chips in the
// text leave after their block (a thread chip's tooltip). Headings add more room above them, so a
// section break reads as one; see `heading`.
const blockGap = {
  default: spacingVars["--spacing-3"],
  ":nth-last-child(1 of :not([popover]))": 0,
};

// The user's code font size (Settings → Preferences, `fontPreferences`).
const CODE_SIZE = "var(--al-code-size)";

const styles = stylex.create({
  root: {
    // Inherits the transcript's size (which follows the user's font scale);
    // only colours, weights and spacing come from tokens.
    lineHeight: 1.625,
    overflowWrap: "break-word",
  },
  // The code palette's own background (`--color-syntax-background`, from
  // the theme), the one the editor and terminal use too — see
  // the desktop app's `lib/codeTheme.ts`.
  codeBlock: {
    marginBlock: 0,
    marginBlockEnd: blockGap,
    overflow: "hidden",
    borderRadius: radiusVars["--radius-element"],
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colorVars["--color-border"],
    backgroundColor: "var(--color-syntax-background)",
  },
  codeHeader: {
    paddingBlock: spacingVars["--spacing-0-5"],
    paddingInlineStart: spacingVars["--spacing-2"],
    paddingInlineEnd: spacingVars["--spacing-1"],
    borderBlockEndWidth: 1,
    borderBlockEndStyle: "solid",
    borderBlockEndColor: colorVars["--color-border"],
    color: colorVars["--color-text-secondary"],
    fontSize: "0.857em",
  },
  // The highlighted body: Astryx `CodeBlock` bare (no header or copy of its
  // own, `container="section"` takes no frame), at the user's code size —
  // its `sm` text reads `--text-supporting-size`.
  code: {
    "--text-supporting-size": CODE_SIZE,
    paddingBlock: spacingVars["--spacing-1"],
  },
  inlineCode: {
    paddingInline: spacingVars["--spacing-1"],
    paddingBlock: spacingVars["--spacing-0-5"],
    borderRadius: radiusVars["--radius-element"],
    backgroundColor: colorVars["--color-background-muted"],
    fontFamily: typographyVars["--font-family-code"],
    fontSize: CODE_SIZE,
    color: colorVars["--color-text-primary"],
  },
  link: {
    color: {
      default: colorVars["--color-text-blue"],
      ":hover": colorVars["--color-text-primary"],
    },
    textDecoration: "underline",
  },
  p: { marginBlock: 0, marginBlockEnd: blockGap },
  list: {
    marginBlock: 0,
    marginBlockEnd: blockGap,
    paddingInlineStart: spacingVars["--spacing-5"],
  },
  ul: { listStyleType: "disc" },
  ol: { listStyleType: "decimal" },
  // Items a small step apart, so a list doesn't read as one paragraph; a
  // nested list or a loose item's paragraphs sit tight inside it.
  li: {
    marginBlockEnd: {
      default: spacingVars["--spacing-1"],
      ":last-child": 0,
    },
    paddingInlineStart: spacingVars["--spacing-0-5"],
    "::marker": { color: colorVars["--color-text-secondary"] },
  },
  blockquote: {
    marginBlock: 0,
    marginInline: 0,
    marginBlockEnd: blockGap,
    paddingBlock: spacingVars["--spacing-0-5"],
    paddingInlineStart: spacingVars["--spacing-3"],
    borderInlineStartWidth: 2,
    borderInlineStartStyle: "solid",
    borderInlineStartColor: colorVars["--color-border-emphasized"],
    color: colorVars["--color-text-secondary"],
  },
  // Headings: primary text, stepped down in size by level, weight 500 (the
  // design guide's ceiling), with room above so each starts a section and a
  // tighter gap below so it belongs to what follows.
  heading: {
    marginBlockStart: {
      default: spacingVars["--spacing-5"],
      ":first-child": 0,
    },
    marginBlockEnd: spacingVars["--spacing-2"],
    fontWeight: fontWeightVars["--font-weight-medium"],
    lineHeight: 1.3,
    color: colorVars["--color-text-primary"],
    fontSize: "1em",
  },
  h1: { fontSize: "1.5em" },
  h2: { fontSize: "1.3em" },
  h3: { fontSize: "1.15em" },
  // h4–h6: body size, set apart by colour and weight only.
  hMinor: {
    marginBlockStart: {
      default: spacingVars["--spacing-4"],
      ":first-child": 0,
    },
  },
  // A Markdown file (Preview) reads as a document: more air before the top
  // two levels, which also get a rule under them.
  hDocument: {
    marginBlockStart: {
      default: spacingVars["--spacing-8"],
      ":first-child": 0,
    },
    marginBlockEnd: spacingVars["--spacing-3"],
    paddingBlockEnd: spacingVars["--spacing-2"],
    borderBlockEndWidth: 1,
    borderBlockEndStyle: "solid",
    borderBlockEndColor: colorVars["--color-border"],
  },
  hr: {
    marginBlock: spacingVars["--spacing-5"],
    height: 0,
    borderWidth: 0,
    borderBlockStartWidth: 1,
    borderBlockStartStyle: "solid",
    borderBlockStartColor: colorVars["--color-border"],
  },
  tableWrap: { marginBlockEnd: blockGap, overflowX: "auto" },
  table: { borderCollapse: "collapse", fontSize: "0.857em" },
  cell: {
    paddingInline: spacingVars["--spacing-2"],
    paddingBlock: spacingVars["--spacing-1"],
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colorVars["--color-border"],
    textAlign: "start",
    // `ThreadMessageBubble` sets `word-break: break-word`, which (unlike
    // `overflow-wrap`) lets a word break anywhere when sizing columns, so
    // short columns got squeezed to a letter or two per line ("Ta/sk/15/0").
    // The wrapper scrolls instead.
    wordBreak: "normal",
  },
  th: {
    backgroundColor: colorVars["--color-background-card"],
    fontWeight: fontWeightVars["--font-weight-medium"],
  },
  strong: {
    fontWeight: fontWeightVars["--font-weight-semibold"],
    color: colorVars["--color-text-primary"],
  },
});

// A fenced code block: a header with the language and a copy button above the
// scrollable code. ```html blocks add a preview (`HtmlCodeBlock.tsx`).
function CodeBlock({
  children,
  position,
}: {
  children?: ReactNode;
  position?: SourcePosition;
}) {
  const { copy, copied } = useCopyToClipboard();
  const language = languageOf(children);
  const runCommand = useContext(RunCommandContext);
  const text = nodeText(children).replace(/\n$/, "");
  const html = useHtmlCodeBlock(language, text, position);
  return (
    <div {...stylex.props(styles.codeBlock)}>
      <HStack align="center" justify="between" xstyle={styles.codeHeader}>
        <span>{language ?? "text"}</span>
        <HStack align="center">
          {html?.actions}
          {runCommand && language && SHELL_LANGUAGES.has(language) && (
            <IconButton
              variant="ghost"
              size="sm"
              label="Open in a new terminal"
              tooltip="Open in a new terminal"
              icon={<Play size={13} />}
              onClick={() => runCommand(text)}
            />
          )}
          <IconButton
            variant="ghost"
            size="sm"
            label="Copy"
            tooltip="Copy"
            icon={copied ? <Check size={13} /> : <Copy size={13} />}
            onClick={() => copy(text)}
          />
        </HStack>
      </HStack>
      {html?.body ?? (
        <HighlightedCode
          code={text}
          language={language ?? "plaintext"}
          hasLanguageLabel={false}
          hasCopyButton={false}
          container="section"
          size="sm"
          width="100%"
          xstyle={styles.code}
        />
      )}
    </div>
  );
}

// A ```ui fence: rendered as Astryx components (`UiBlock`), or a placeholder
// while the reply is still streaming and the closing fence hasn't come.
function UiFence({
  children,
  start,
  end,
}: {
  children?: ReactNode;
  start?: number;
  end?: number;
}) {
  const { content, isStreaming } = useContext(SourceContext);
  const raw = content.slice(start ?? 0, end ?? content.length);
  const closed = /\n[ \t>]*([`~]{3,})[ \t]*$/.test(raw.trimEnd());
  return (
    <UiBlock
      source={nodeText(children).replace(/\n$/, "")}
      isPending={isStreaming && !closed}
    />
  );
}

// A link: the host's `openLink` handles what it opens in the app (the
// desktop app routes local files with its `fileLinks.ts` in `@ai-leash/core/workspace`); anything
// it leaves opens in a new window — the system browser.
function Link({ href, children, ...props }: ComponentProps<"a">) {
  const { openLink } = useUiHost();
  const base = useContext(LinkBaseContext);
  return (
    <a
      {...props}
      href={href}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => {
        if (href && openLink(href, base)) e.preventDefault();
      }}
      {...stylex.props(styles.link)}
    >
      {children}
    </a>
  );
}

// react-markdown blanks URLs with schemes outside its safe list, `file:`
// among them; a `file://` link is kept for the opener to route.
function urlTransform(url: string): string {
  return /^file:\/\//i.test(url) ? url : defaultUrlTransform(url);
}

// Whether this is a Markdown file's Preview (`isDocument`), where the top
// two heading levels get document spacing and a rule.
const DocumentContext = createContext(false);

function Heading({
  level,
  ...props
}: { level: 1 | 2 | 3 | 4 | 5 | 6 } & ComponentProps<"h1">) {
  const isDocument = useContext(DocumentContext);
  const Tag = `h${level}` as const;
  return (
    <Tag
      {...props}
      {...stylex.props(
        styles.heading,
        level === 1 && styles.h1,
        level === 2 && styles.h2,
        level === 3 && styles.h3,
        level >= 4 && styles.hMinor,
        isDocument && level <= 2 && styles.hDocument,
      )}
    />
  );
}

// react-markdown hands each element a `node` (the mdast node) along with its
// HTML props; it isn't a DOM attribute, so it's dropped before spreading.
const components: Components = {
  a: ({ node: _, ...props }) => <Link {...props} />,
  code: ({ node: _, className, children, ...props }) => {
    if (!/language-/.test(className ?? "")) {
      return (
        <code {...props} {...stylex.props(styles.inlineCode)}>
          {children}
        </code>
      );
    }
    // Fenced: keeps react-markdown's own `language-*` class, the one
    // `className` left in the app — it isn't styling, `CodeBlock` reads it
    // to pick the language.
    return (
      <code className={className} {...props}>
        {children}
      </code>
    );
  },
  pre: ({ node, children }) =>
    languageOf(children) === "ui" ? (
      <UiFence
        start={node?.position?.start.offset}
        end={node?.position?.end.offset}
      >
        {children}
      </UiFence>
    ) : (
      <CodeBlock position={node?.position}>{children}</CodeBlock>
    ),
  p: ({ node: _, ...props }) => <p {...props} {...stylex.props(styles.p)} />,
  ul: ({ node: _, ...props }) => (
    <ul {...props} {...stylex.props(styles.list, styles.ul)} />
  ),
  ol: ({ node: _, ...props }) => (
    <ol {...props} {...stylex.props(styles.list, styles.ol)} />
  ),
  blockquote: ({ node: _, ...props }) => (
    <blockquote {...props} {...stylex.props(styles.blockquote)} />
  ),
  h1: ({ node: _, ...props }) => <Heading level={1} {...props} />,
  h2: ({ node: _, ...props }) => <Heading level={2} {...props} />,
  h3: ({ node: _, ...props }) => <Heading level={3} {...props} />,
  h4: ({ node: _, ...props }) => <Heading level={4} {...props} />,
  h5: ({ node: _, ...props }) => <Heading level={5} {...props} />,
  h6: ({ node: _, ...props }) => <Heading level={6} {...props} />,
  li: ({ node: _, ...props }) => <li {...props} {...stylex.props(styles.li)} />,
  hr: ({ node: _, ...props }) => <hr {...props} {...stylex.props(styles.hr)} />,
  table: ({ node: _, ...props }) => (
    <div {...stylex.props(styles.tableWrap)}>
      <table {...props} {...stylex.props(styles.table)} />
    </div>
  ),
  th: ({ node: _, ...props }) => (
    <th {...props} {...stylex.props(styles.cell, styles.th)} />
  ),
  td: ({ node: _, ...props }) => (
    <td {...props} {...stylex.props(styles.cell)} />
  ),
  strong: ({ node: _, ...props }) => (
    <strong {...props} {...stylex.props(styles.strong)} />
  ),
};

// Used for assistant/sub-agent text only — user messages are shown as plain
// `whitespace-pre-wrap` text, since they're typed input rather than
// generated prose (matches the convention most chat UIs use). Hand-written
// (no Astryx/registry equivalent), styled with StyleX + Astryx tokens.
//
// `memo`'d (on `content`), with its plugin list hoisted: a streamed chunk
// re-renders the transcript around it, and without this every message's
// Markdown would be re-parsed on every chunk, not just the one growing.
const remarkPlugins = [remarkGfm, remarkBreaks];
// A Markdown file, not a thread message: its soft-wrapped lines join up, as
// CommonMark has them, instead of each becoming a line break.
const documentPlugins = [remarkGfm];
// Agent-written text in a transcript (`ThreadMentionTokenContext`), whose
// `@thread:<handle>` tokens may name threads.
const linkPlugins = [...remarkPlugins, remarkThreadMentionTokens];
const NONE: readonly string[] = [];

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: {
    hName: string;
    hProperties:
      | InlineMention
      | InlineThreadMention
      | InlineTabMention
      | { command: string };
  };
}

// Remark step: the `@path` tokens in plain text (not code) that name one
// of `mentions` become `mention` elements, drawn by `MentionBadge`, and the
// `@thread:<handle>` ones naming one of `threads` become `threadmention` elements,
// drawn by `ThreadMentionBadge`, and the `@terminal:` and `@browser:` ones naming
// one of `tabs` become `tabmention` elements, drawn by `TabMentionBadge`.
function remarkMentions(
  mentions: readonly string[],
  threads: readonly string[],
  tabs: readonly InlineTabMention[],
) {
  function walk(node: MdNode) {
    if (!node.children) return;
    node.children = node.children.flatMap((child): MdNode[] => {
      if (child.type !== "text" || !child.value?.includes("@")) {
        walk(child);
        return [child];
      }
      const parts = splitInlineMentions(child.value, mentions, threads, tabs);
      return parts.map((part) => {
        if (typeof part === "string") return { type: "text", value: part };
        const name = isInlineThreadMention(part)
          ? "threadmention"
          : isInlineTabMention(part)
            ? "tabmention"
            : "mention";
        return {
          type: name,
          children: [],
          data: { hName: name, hProperties: part },
        };
      });
    });
  }
  return () => walk;
}

function MentionBadge({ node }: { node?: { properties?: unknown } }) {
  const render = useContext(MentionBadgeContext);
  const mention = node?.properties as InlineMention | undefined;
  return mention && render ? render(mention) : null;
}

function ThreadMentionBadge({ node }: { node?: { properties?: unknown } }) {
  const render = useContext(ThreadMentionBadgeContext);
  const ref = node?.properties as InlineThreadMention | undefined;
  return ref && render ? render(ref) : null;
}

function TabMentionBadge({ node }: { node?: { properties?: unknown } }) {
  const render = useContext(TabMentionBadgeContext);
  const mention = node?.properties as InlineTabMention | undefined;
  return mention && render ? render(mention) : null;
}

// An `@thread:<handle>` token in an agent's text (`remarkThreadMentionTokens`), drawn by
// the transcript (`ThreadMentionTokenContext`): a chip for a thread it knows, else the
// token as it was written, as text or inline code.
function ThreadMentionTokenBadge({
  node,
}: {
  node?: { properties?: unknown };
}) {
  const render = useContext(ThreadMentionTokenContext);
  const link = node?.properties as ThreadMentionToken | undefined;
  if (!link) return null;
  const fallback =
    link.kind === "code" ? (
      <code {...stylex.props(styles.inlineCode)}>{link.text}</code>
    ) : (
      link.text
    );
  return render ? render(link, fallback) : fallback;
}

// Remark step: a message that opens with a slash command (`command`, e.g.
// "/compact") gets that command as a `command` element, drawn by
// `CommandToken`; only where the first paragraph's text starts with it, so
// a "/compact" further on (or in code) stays text.
function remarkLeadingCommand(command: string) {
  return () => (tree: MdNode) => {
    const paragraph = tree.children?.[0];
    if (paragraph?.type !== "paragraph" || !paragraph.children) return;
    const [first, ...others] = paragraph.children;
    if (first?.type !== "text" || !first.value?.startsWith(command)) return;
    const rest = first.value.slice(command.length);
    paragraph.children = [
      {
        type: "command",
        children: [],
        data: { hName: "command", hProperties: { command } },
      },
      ...(rest ? [{ type: "text", value: rest }] : []),
      ...others,
    ];
  };
}

// A leading slash command, highlighted the way Astryx highlights one in a
// sent message: `ChatTokenizedText` with the command as its token, which
// draws it as an inline Badge sized to the line.
function CommandToken({ node }: { node?: { properties?: unknown } }) {
  const command = (node?.properties as { command?: unknown } | undefined)
    ?.command;
  if (typeof command !== "string") return null;
  return (
    <ChatTokenizedText tokens={[{ value: command, label: command }]}>
      {command}
    </ChatTokenizedText>
  );
}

// `mention`, `threadmention`, `tabmention` and `command` aren't HTML tags, so they're outside
// `Components`' keys.
const tokenComponents = {
  ...components,
  mention: MentionBadge,
  threadmention: ThreadMentionBadge,
  tabmention: TabMentionBadge,
  threadmentiontoken: ThreadMentionTokenBadge,
  command: CommandToken,
} as Components;

// One parse of one stretch of Markdown: a whole text, or one block of a reply
// that's streaming. Its elements come without a wrapper, so blocks drawn one
// after another lay out as the whole text does. `memo`'d, so a block that's
// done isn't parsed again.
const MarkdownPart = memo(function MarkdownPart({
  content,
  isStreaming,
  plugins,
}: {
  content: string;
  isStreaming: boolean;
  plugins: ComponentProps<typeof ReactMarkdown>["remarkPlugins"];
}) {
  const source = useMemo(
    () => ({ content, isStreaming }),
    [content, isStreaming],
  );
  return (
    <SourceContext.Provider value={source}>
      <MarkdownSourceContext.Provider value={content}>
        <ReactMarkdown
          remarkPlugins={plugins}
          urlTransform={urlTransform}
          components={
            plugins === remarkPlugins || plugins === documentPlugins
              ? components
              : tokenComponents
          }
        >
          {content}
        </ReactMarkdown>
      </MarkdownSourceContext.Provider>
    </SourceContext.Provider>
  );
});

// A fenced ```ui block is rendered as rich UI (`UiBlock`, spec in
// `@ai-leash/core/text`'s `uiSpec.ts`). `isStreaming` says the text is still
// growing, so an unclosed ```ui block shows a placeholder instead of its
// partial JSON.
// `mentions`: a sent user message's attached paths, drawn inline as
// badges (via `MentionBadgeContext`) where the text tags them.
// `threads`: the threads it mentions (`@thread:<handle>`), likewise drawn inline
// as chips (via `ThreadMentionBadgeContext`).
// `tabs`: the terminals and Browser tabs it mentions (`tabMentionsOf`), the same
// way (via `TabMentionBadgeContext`).
// Agent-written text, under a `ThreadMentionTokenContext` provider: its
// `@thread:<handle>` tokens, bare or as a code span of their own, are drawn
// through it (`remarkThreadMentionTokens`), as chips for the threads it resolves.
// `command`: the slash command a sent user message opens with ("/compact"),
// highlighted as a token (`CommandToken`).
// `isDocument`: a Markdown file's contents (the file viewer's Preview),
// where a single newline is a soft wrap, not a line break.
//
// A reply that streams is drawn block by block (`createBlockSplitter`), so a
// chunk costs what its last block does, not the whole reply. It stays that
// way once it's done, so nothing in it is drawn anew then.
function Markdown({
  content,
  isStreaming = false,
  mentions,
  threads,
  tabs,
  command,
  isDocument = false,
}: {
  content: string;
  isStreaming?: boolean;
  mentions?: readonly string[];
  threads?: readonly string[];
  tabs?: readonly InlineTabMention[];
  command?: string;
  isDocument?: boolean;
}) {
  const [split, setSplit] = useState(() =>
    isStreaming ? createBlockSplitter() : null,
  );
  if (isStreaming && !split) setSplit(() => createBlockSplitter());
  // Memoized on `mentions`, `threads`, `tabs` and `command` by the React Compiler (a
  // sent message's lists are stable while it's on screen).
  const hasThreadMentionTokens = useContext(ThreadMentionTokenContext) !== null;
  const hasMentions =
    (mentions !== undefined && mentions.length > 0) ||
    (threads !== undefined && threads.length > 0) ||
    (tabs !== undefined && tabs.length > 0);
  const plugins = isDocument
    ? documentPlugins
    : hasMentions || command
      ? [
          ...remarkPlugins,
          ...(hasMentions
            ? [remarkMentions(mentions ?? NONE, threads ?? NONE, tabs ?? [])]
            : []),
          ...(command ? [remarkLeadingCommand(command)] : []),
          ...(hasThreadMentionTokens ? [remarkThreadMentionTokens] : []),
        ]
      : hasThreadMentionTokens
        ? linkPlugins
        : remarkPlugins;
  return (
    <div {...stylex.props(styles.root)}>
      <DocumentContext.Provider value={isDocument}>
        {/* A message with tokens of its own is typed, not streamed. */}
        {split && !hasMentions && !command ? (
          split(content).map((block, i) => (
            <MarkdownPart
              // biome-ignore lint/suspicious/noArrayIndexKey: blocks are only added at the end
              key={i}
              content={block}
              // Only the last one can still be growing.
              isStreaming={isStreaming}
              plugins={plugins}
            />
          ))
        ) : (
          <MarkdownPart
            content={content}
            isStreaming={isStreaming}
            plugins={plugins}
          />
        )}
      </DocumentContext.Provider>
    </div>
  );
}

export default memo(Markdown);
