// The composer's `:` emoji picker: what's being typed, and what it matches.
// The emoji are `emojibase-data`'s, which follows each Unicode release, loaded
// the first time they're needed. Their shortcodes are GitHub's, then
// Emojibase's own, which also name the emoji GitHub hasn't got yet.

export interface Emoji {
  emoji: string;
  // The shortcodes, without colons; the first is the one shown.
  names: string[];
  tags: string[];
  description: string;
}

export interface EmojiQuery {
  // Where its `:` is in the text.
  start: number;
  name: string;
  // The closing `:` is typed: only that very shortcode matches.
  isClosed: boolean;
}

const MAX_MATCHES = 50;

// What's read of an `emojibase-data` entry.
interface EmojiData {
  unicode: string;
  hexcode: string;
  label: string;
  tags?: string[];
  // Missing on the regional indicators, which are only halves of a flag.
  group?: number;
}

// Shortcodes by hexcode.
type Shortcodes = Record<string, string | string[] | undefined>;

let loading: Promise<Emoji[]> | null = null;

// No `with { type: "json" }` on these: Vite's dev server serves JSON as a
// JavaScript module but keeps the attribute, and the browser then refuses it.
async function readEmoji(): Promise<Emoji[]> {
  const [data, github, emojibase] = await Promise.all([
    import("emojibase-data/en/compact.json"),
    import("emojibase-data/en/shortcodes/github.json"),
    import("emojibase-data/en/shortcodes/emojibase.json"),
  ]);
  const sources: Shortcodes[] = [github.default, emojibase.default];
  return (data.default as EmojiData[])
    .filter((e) => e.group !== undefined)
    .map((e) => ({
      emoji: e.unicode,
      names: [...new Set(sources.flatMap((codes) => codes[e.hexcode] ?? []))],
      tags: e.tags ?? [],
      description: e.label,
    }))
    .filter((e) => e.names.length > 0);
}

export function loadEmoji(): Promise<Emoji[]> {
  loading ??= readEmoji().catch((error: unknown) => {
    // The next `:` tries again.
    loading = null;
    throw error;
  });
  return loading;
}

// The shortcode being typed right before `caret`: a `:` at the start or after
// a space or an opening bracket, then at least two characters, so `16:30`,
// `std::vec`, `note: this` and `:D` aren't one. Null in a shell command
// (`!…`), where a `:` is the command's own.
export function emojiQueryAt(text: string, caret: number): EmojiQuery | null {
  if (text.startsWith("!")) return null;
  const match = /(?:^|[\s([{])(:([\w+-]{2,})(:?))$/.exec(text.slice(0, caret));
  if (!match) return null;
  return {
    start: caret - match[1].length,
    name: match[2].toLowerCase(),
    isClosed: match[3] !== "",
  };
}

// How well `name` matches, lower is better: the shortcode itself, its start,
// the start of a word in it, the start of a tag. Null for no match. Not
// fuzzy: scattered letters would find something for almost any word.
function rank(emoji: Emoji, name: string): number | null {
  if (emoji.names.includes(name)) return 0;
  if (emoji.names.some((n) => n.startsWith(name))) return 1;
  if (emoji.names.some((n) => n.includes(`_${name}`))) return 2;
  if (emoji.tags.some((t) => t.startsWith(name))) return 3;
  return null;
}

// The emoji `query` matches, best first, equal ones in the list's order.
export function matchEmoji(
  all: readonly Emoji[],
  { name, isClosed }: EmojiQuery,
): Emoji[] {
  if (isClosed) return all.filter((e) => e.names.includes(name));
  return all
    .map((emoji) => ({ emoji, rank: rank(emoji, name) }))
    .filter((r): r is { emoji: Emoji; rank: number } => r.rank !== null)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, MAX_MATCHES)
    .map((r) => r.emoji);
}
