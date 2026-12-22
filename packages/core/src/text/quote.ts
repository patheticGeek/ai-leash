// Quoting transcript text into the message box (`QuoteSelection`): the
// selection's plain text as a Markdown blockquote, put in at the caret.

// `> ` before every line of `text` (trailing whitespace trimmed first);
// blank lines become a bare `>`, so the quote stays one block. Ends in two
// newlines, so the reply starts on its own paragraph under it.
// Zero-width characters are dropped first: code and shell output blocks
// pad their empty lines with a zero-width space, which `trim` keeps.
export function formatQuote(text: string): string {
  const lines = text
    .replace(/[\u200B\uFEFF]/g, "")
    .trimEnd()
    .split(/\r\n|\r|\n/);
  const quoted = lines.map((line) =>
    line.trim() === "" ? ">" : `> ${line.trimEnd()}`,
  );
  return `${quoted.join("\n")}\n\n`;
}

// `value` with the quote of `text` replacing `start`..`end` (the caret or
// the selection in the box), plus where the caret goes: at the start of the
// paragraph after it. Wherever it lands, the quote is its own paragraph: one
// empty line before it (none at the very start of the box) and one after,
// counting the newlines already there, so a caret in the middle of a line
// splits it around the quote and an existing blank line isn't doubled.
export function insertQuote(
  value: string,
  start: number,
  end: number,
  text: string,
): { value: string; caret: number } {
  const before = value.slice(0, start);
  const after = value.slice(end);
  const lead =
    before === "" || before.endsWith("\n\n")
      ? ""
      : before.endsWith("\n")
        ? "\n"
        : "\n\n";
  // `formatQuote` ends in "\n\n"; drop as many of those as `after` already
  // starts with, so there's exactly one empty line between them.
  const quote = formatQuote(text);
  const existing = /^\n{0,2}/.exec(after)?.[0].length ?? 0;
  const inserted = `${lead}${quote.slice(0, quote.length - existing)}`;
  return {
    value: `${before}${inserted}${after}`,
    caret: before.length + lead.length + quote.length,
  };
}
