// What the exit notice's first line says of how it ended
// (`run::Run::describe_status`): "exited with code 1", "stopped".
export function terminalExitLabel(result: string | undefined): string {
  const status = result?.split("\n", 1)[0] ?? "";
  if (/\bstopped\b/.test(status)) return "Terminal stopped ·";
  const code = /exited with code (\d+)/.exec(status)?.[1];
  return code !== undefined && code !== "0"
    ? "Terminal failed ·"
    : "Terminal finished ·";
}

// The notice as Markdown: its status line ("(no output)", or "Last part of
// its output:" when it was cut, after it), then the output in a code block
// (fenced longer than any backtick run in it). The notice puts a `---`
// line before the output (`tools::terminal_tools::exit_notice`).
export function terminalExitContent(result: string): string {
  const cut = result.indexOf("\n---\n");
  if (cut < 0) return result.split("\n").join("\n\n");
  const head = result.slice(0, cut).split("\n").join("\n\n");
  const output = result.slice(cut + "\n---\n".length);
  const longest = Math.max(
    2,
    ...(output.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = "`".repeat(longest + 1);
  return `${head}\n\n${fence}\n${output}\n${fence}`;
}
