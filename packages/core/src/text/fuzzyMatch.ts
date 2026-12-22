// The command palette's matcher. The scoring is fzf's own algorithm (the
// `fzf` package, fzf-for-js, at its defaults), the same one the composer's
// `@` picker ranks files with in Rust (`nucleo-matcher`). Around it, this
// file keeps what the palette needs from its data:
// - case- and separator-blind: `-`, `_`, `/`, `.`, `#` and whitespace all
//   count as one separator (`normalize`), so `ai leash` finds `ai-leash`;
// - every query word has to match somewhere in the row's fields (title,
//   project, task number (`Task 12`), group), each word in whichever field
//   it matches best, and the row's score is the sum;
// - a field that is the whole query, then one that starts with it, ranks
//   above every other match; below those fzf's ranking holds: word starts
//   above mid-word runs above scattered letters.
// Higher scores rank first.
import { Fzf } from "fzf";

// `#` too, so a search for `12` or `#12` still finds Task 12
// (`taskSearchText`): it's a search box, not a task reference.
const SEPARATORS = /[-_/.#\s]+/g;

// Above any fzf score for a palette-length query.
const TIER = 1_000_000;
const EXACT = 2 * TIER; // the whole query is a whole field
const PREFIX = TIER; // a field starts with the whole query

// Lower case, each run of separators one space, no space at either end.
export function normalize(text: string): string {
  return text.toLowerCase().replace(SEPARATORS, " ").trim();
}

interface Field {
  row: number;
  text: string;
}

// Each row's score for `query`, or `null` where any query word matches
// none of its fields. An empty query matches everything at 0.
function scoreRows(query: string, rows: string[][]): (number | null)[] {
  const q = normalize(query);
  if (q === "") return rows.map(() => 0);
  const normalized = rows.map((fields) =>
    fields.map(normalize).filter((f) => f !== ""),
  );
  const fields: Field[] = normalized.flatMap((texts, row) =>
    texts.map((text) => ({ row, text })),
  );
  const fzf = new Fzf(fields, { selector: (f) => f.text });

  const scores: (number | null)[] = normalized.map((texts) =>
    texts.includes(q) ? EXACT : texts.some((f) => f.startsWith(q)) ? PREFIX : 0,
  );
  for (const word of q.split(" ")) {
    const best = new Map<number, number>();
    for (const { item, score } of fzf.find(word)) {
      best.set(item.row, Math.max(best.get(item.row) ?? 0, score));
    }
    scores.forEach((score, row) => {
      const s = best.get(row);
      scores[row] = score === null || s === undefined ? null : score + s;
    });
  }
  return scores;
}

// The query's score against one row's searchable fields, or `null` when any
// query word matches nothing.
export function fuzzyScore(query: string, fields: string[]): number | null {
  return scoreRows(query, [fields])[0];
}

// The items the query matches, best first; equal scores keep their order.
export function fuzzyFilter<T>(
  query: string,
  items: readonly T[],
  fields: (item: T) => string[],
): T[] {
  const scores = scoreRows(query, items.map(fields));
  return items
    .map((item, index) => ({ item, index, score: scores[index] }))
    .filter(
      (r): r is { item: T; index: number; score: number } => r.score !== null,
    )
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((r) => r.item);
}
