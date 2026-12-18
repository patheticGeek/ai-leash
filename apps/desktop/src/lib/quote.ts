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
// the selection in the box), plus where the caret goes: just after it.
// Text before the caret that doesn't end in a newline gets one first, so
// the quote starts on its own line.
export function insertQuote(
  value: string,
  start: number,
  end: number,
  text: string,
): { value: string; caret: number } {
  const before = value.slice(0, start);
  const lead = before !== "" && !before.endsWith("\n") ? "\n" : "";
  const inserted = `${lead}${formatQuote(text)}`;
  return {
    value: `${before}${inserted}${value.slice(end)}`,
    caret: before.length + inserted.length,
  };
}
