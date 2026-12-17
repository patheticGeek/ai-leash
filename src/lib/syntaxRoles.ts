import { type Tag, tags as t, tagHighlighter } from "@lezer/highlight";

// The one map from CodeMirror's highlight tags to the theme's syntax roles.
// Each role is a `--color-syntax-<role>` token and, under the same name, an
// Astryx `CodeBlock` token type. The editor colours tags through it
// (`codeTheme.ts`), and every `CodeBlock` gets its tokens from the same
// Lezer parse through it (`codeHighlight.ts`), so a piece of code is
// coloured the same wherever it shows.

export type SyntaxRole =
  | "keyword"
  | "operator"
  | "string"
  | "comment"
  | "number"
  | "constant"
  | "function"
  | "type"
  | "variable"
  | "property"
  | "tag"
  | "attribute"
  | "punctuation";

export const SYNTAX_ROLES: { tag: Tag[]; role: SyntaxRole }[] = [
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword], role: "keyword" },
  {
    tag: [t.operatorKeyword, t.operator, t.derefOperator],
    role: "operator",
  },
  {
    tag: [
      t.string,
      t.special(t.string),
      t.character,
      t.regexp,
      t.inserted,
      t.attributeValue,
    ],
    role: "string",
  },
  {
    tag: [
      t.comment,
      t.lineComment,
      t.blockComment,
      t.docComment,
      t.meta,
      t.documentMeta,
      t.url,
    ],
    role: "comment",
  },
  { tag: [t.number, t.integer, t.float, t.unit], role: "number" },
  {
    tag: [
      t.bool,
      t.null,
      t.atom,
      t.constant(t.name),
      t.standard(t.name),
      t.escape,
      t.color,
    ],
    role: "constant",
  },
  {
    tag: [
      t.function(t.variableName),
      t.function(t.propertyName),
      t.macroName,
      t.labelName,
      t.link,
    ],
    role: "function",
  },
  {
    tag: [
      t.typeName,
      t.className,
      t.namespace,
      t.self,
      t.annotation,
      t.modifier,
    ],
    role: "type",
  },
  {
    tag: [t.variableName, t.definition(t.name), t.name, t.monospace],
    role: "variable",
  },
  { tag: [t.propertyName, t.definition(t.propertyName)], role: "property" },
  { tag: [t.tagName, t.deleted], role: "tag" },
  { tag: [t.attributeName], role: "attribute" },
  {
    tag: [
      t.punctuation,
      t.separator,
      t.bracket,
      t.angleBracket,
      t.squareBracket,
      t.paren,
      t.brace,
      t.processingInstruction,
      t.contentSeparator,
    ],
    role: "punctuation",
  },
];

/** Names each highlighted range by its role, for `highlightTree`. */
export const roleHighlighter = tagHighlighter(
  SYNTAX_ROLES.map(({ tag, role }) => ({ tag, class: role })),
);
