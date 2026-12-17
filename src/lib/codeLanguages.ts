import {
  LanguageDescription,
  LanguageSupport,
  StreamLanguage,
  type StreamParser,
} from "@codemirror/language";
import { languages as languageData } from "@codemirror/language-data";

// Which language a file is, by its name: the one mapping every code view
// that picks a language from a filename uses — the editor (`FileEditorTab`,
// CodeMirror, loaded lazily), Markdown fences in the editor, and the Diff
// tab's blocks (Astryx `CodeBlock`, `codeBlockLanguageFor`). Highlighting
// colours come from `lib/codeTheme.ts` whatever the language.
//
// `@codemirror/language-data` knows about 100 languages, by extension and
// by whole filename (`Dockerfile`, `CMakeLists.txt`, `PKGBUILD`), and loads
// each one the first time it's needed. `EXTRA_LANGUAGES` adds what a typical
// repo has that it lacks.

const legacy = (parser: StreamParser<unknown>) =>
  new LanguageSupport(StreamLanguage.define(parser));

// `.gitignore` and friends: `#` comments, `!` negations, and the patterns.
const ignoreFile: StreamParser<null> = {
  name: "ignore",
  startState: () => null,
  token(stream) {
    if (stream.sol() && stream.match(/^\s*#.*/)) return "comment";
    if (stream.sol() && stream.eat("!")) return "operator";
    if (stream.match(/^[*?]+/) || stream.match(/^\[[^\]]*\]/)) {
      return "keyword";
    }
    if (stream.eat("/")) return "punctuation";
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: "#" } },
};

const EXTRA_LANGUAGES: LanguageDescription[] = [
  // `.env`, `.env.local`, `.env.example`: KEY=value lines, which the
  // properties mode reads as keys, values and `#` comments.
  LanguageDescription.of({
    name: "dotenv",
    extensions: ["env"],
    filename: /^\.env(\..+)?$/,
    load: () =>
      import("@codemirror/legacy-modes/mode/properties").then((m) =>
        legacy(m.properties),
      ),
  }),
  LanguageDescription.of({
    name: "Ignore file",
    filename: /^\.[\w-]*ignore$/,
    load: async () => legacy(ignoreFile as StreamParser<unknown>),
  }),
  // Shell start-up files, which have no extension.
  LanguageDescription.of({
    name: "Shell",
    filename:
      /^\.(bashrc|bash_profile|bash_logout|profile|zshrc|zshenv|zprofile|envrc)$/,
    load: () =>
      import("@codemirror/legacy-modes/mode/shell").then((m) =>
        legacy(m.shell),
      ),
  }),
  LanguageDescription.of({
    name: "Svelte",
    extensions: ["svelte"],
    load: () =>
      import("@replit/codemirror-lang-svelte").then((m) => m.svelte()),
  }),
  LanguageDescription.of({
    name: "HCL",
    alias: ["terraform", "tf"],
    extensions: ["hcl", "tf", "tfvars"],
    load: () => import("codemirror-lang-hcl").then((m) => m.hcl()),
  }),
  LanguageDescription.of({
    name: "Nix",
    extensions: ["nix"],
    load: () => import("@replit/codemirror-lang-nix").then((m) => m.nix()),
  }),
];

/** Every language the app highlights: the extras first, so their filename
 * patterns win, then all of `@codemirror/language-data`. Also what Markdown
 * fences pick from by their info string. */
export const allLanguages: readonly LanguageDescription[] = [
  ...EXTRA_LANGUAGES,
  ...languageData,
];

function baseName(path: string): string {
  return path.slice(
    Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1,
  );
}

/** The language a file is written in, by its name (a whole path works too),
 * or null for plain text. Extensions match case-insensitively (`README.MD`),
 * whole filenames exactly. */
export function languageForFile(path: string): LanguageDescription | null {
  const name = baseName(path);
  const langs = allLanguages as LanguageDescription[];
  const found = LanguageDescription.matchFilename(langs, name);
  if (found) return found;
  const dot = name.lastIndexOf(".");
  if (dot < 0) return null;
  const lowered = name.slice(0, dot) + name.slice(dot).toLowerCase();
  return lowered === name
    ? null
    : LanguageDescription.matchFilename(langs, lowered);
}

/** Whether a file is Markdown, which the editor gives a Preview. */
export function isMarkdownFile(path: string): boolean {
  return languageForFile(path)?.name === "Markdown";
}

// Astryx `CodeBlock`'s tokenizer names, for the languages it knows, by the
// CodeMirror language's name. A language it doesn't know shows as plain
// text, as before.
const CODE_BLOCK_NAMES: Record<string, string> = {
  TypeScript: "ts",
  TSX: "tsx",
  JavaScript: "js",
  JSX: "jsx",
  JSON: "json",
  "JSON-LD": "json",
  HTML: "html",
  Vue: "html",
  Svelte: "html",
  "Angular Template": "html",
  XML: "xml",
  CSS: "css",
  SCSS: "scss",
  LESS: "less",
  Python: "python",
  Cython: "python",
  Shell: "bash",
  PHP: "php",
  YAML: "yaml",
  Markdown: "markdown",
  C: "c",
  "C++": "cpp",
  SQL: "sql",
  PostgreSQL: "sql",
  MySQL: "sql",
  "MariaDB SQL": "sql",
  "MS SQL": "sql",
  SQLite: "sql",
  PLSQL: "sql",
  Rust: "rust",
  Kotlin: "kotlin",
  Swift: "swift",
  Go: "go",
  Ruby: "ruby",
  Java: "java",
  Lua: "lua",
  TOML: "toml",
  Dockerfile: "dockerfile",
  PowerShell: "powershell",
  "Objective-C": "objc",
  "Objective-C++": "objc",
};

/** The Astryx `CodeBlock` language for a file — the same language the
 * editor picks, in the names CodeBlock's tokenizer takes; otherwise its
 * extension, which CodeBlock also takes as an alias (`gql`, `kts`) and
 * shows as plain text when it doesn't know it. */
export function codeBlockLanguageFor(path: string): string {
  const name = languageForFile(path)?.name;
  if (name && CODE_BLOCK_NAMES[name]) return CODE_BLOCK_NAMES[name];
  const base = baseName(path);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "plaintext";
}
