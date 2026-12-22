import {
  type CodeLanguage,
  type CodeLanguageToken,
  createCodeLanguage,
} from "@astryxdesign/core/CodeBlock";
import { type Language, LanguageDescription } from "@codemirror/language";
import { highlightTree } from "@lezer/highlight";
import { useEffect, useState } from "react";
import {
  allLanguages,
  languageForFile,
  markdownWithFences,
} from "./codeLanguages";
import { roleHighlighter } from "./syntaxRoles";

// Astryx `CodeBlock` highlighted by the editor's own parsers: every code
// block (thread fences, tool calls, diffs, prompts) gets a custom language
// (`createCodeLanguage`) whose tokens come from the same Lezer parse and the
// same tag-to-role map (`syntaxRoles.ts`) as the editor, so Astryx's own
// regex grammars never run and code reads the same everywhere. Go through
// `ui/CodeBlock`, which resolves the language for you.

const PLAIN = new Set(["", "plaintext", "text", "txt", "plain"]);

/** The language a code block's word names: a fence's info string (`ts`,
 * `yml`, `bash`, `TypeScript`) by language name or alias, else as a file
 * extension. Null for plain text. */
export function languageForWord(word: string): LanguageDescription | null {
  const lower = word.trim().toLowerCase();
  if (PLAIN.has(lower)) return null;
  const langs = allLanguages as LanguageDescription[];
  return (
    LanguageDescription.matchLanguageName(langs, lower, false) ??
    languageForFile(`file.${lower}`)
  );
}

// The parser for a language, once it's loaded.
function parserFor(language: LanguageDescription): Language | null {
  if (language.name === "Markdown") return markdownWithFences().language;
  return language.support?.language ?? null;
}

/** `code`'s tokens in Astryx's shape: the Lezer parse's highlighted ranges,
 * each named by its role. Unstyled text gets none and shows in the block's
 * plain colour. */
export function lezerTokens(
  language: Language,
  code: string,
): CodeLanguageToken[] {
  const tokens: CodeLanguageToken[] = [];
  highlightTree(
    language.parser.parse(code),
    roleHighlighter,
    (from, to, cls) => {
      // Nested rules can stack classes; the innermost (last) is the token's.
      const type = cls.split(" ").pop();
      if (type) tokens.push({ type, start: from, end: to });
    },
  );
  return tokens;
}

// One language value per label and parser, so a block's language is the
// same object across renders and CodeBlock doesn't re-tokenize.
const cache = new Map<string, Map<Language | null, CodeLanguage>>();

function codeLanguage(label: string, parser: Language | null): CodeLanguage {
  let byParser = cache.get(label);
  if (!byParser) {
    byParser = new Map();
    cache.set(label, byParser);
  }
  let value = byParser.get(parser);
  if (!value) {
    value = createCodeLanguage({
      name: label,
      identifiers: [label],
      tokenize: parser ? (code) => lezerTokens(parser, code) : () => [],
    });
    byParser.set(parser, value);
  }
  return value;
}

/** A code block's language: by file `path` when given (the Diff tab), else
 * by `word` (a fence's info string, or a fixed `json`/`bash`). Plain text
 * until its parser has loaded — as in the editor — then re-renders with it.
 * The loaded parser is kept in state, not read off the description: the
 * React Compiler memoizes on inputs, and a finished load isn't one. */
export function useCodeLanguage(word = "plaintext", path?: string) {
  const language = path ? languageForFile(path) : languageForWord(word);
  const [loaded, setLoaded] = useState<{
    language: LanguageDescription;
    parser: Language;
  } | null>(null);
  useEffect(() => {
    if (!language) return;
    let isCurrent = true;
    const ready = parserFor(language);
    if (ready) {
      setLoaded({ language, parser: ready });
      return;
    }
    language.load().then(
      () => {
        const parser = parserFor(language);
        if (isCurrent && parser) setLoaded({ language, parser });
      },
      // Couldn't load: stays plain text.
      () => {},
    );
    return () => {
      isCurrent = false;
    };
  }, [language]);
  const parser =
    language && loaded?.language === language
      ? loaded.parser
      : language
        ? parserFor(language)
        : null;
  const label = path ? (language?.name.toLowerCase() ?? "plaintext") : word;
  return codeLanguage(label, parser);
}

// What a thread shows most, loaded at start-up so a reply's first code block
// is already highlighted rather than plain for a moment.
const COMMON = [
  "TypeScript",
  "TSX",
  "JavaScript",
  "JSON",
  "Shell",
  "Python",
  "Rust",
  "YAML",
  "diff",
];

export function preloadCodeLanguages() {
  for (const name of COMMON) {
    void languageForWord(name)
      ?.load()
      .catch(() => {});
  }
}
