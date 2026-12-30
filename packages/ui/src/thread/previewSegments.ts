export interface PreviewSegment {
  text: string;
  // A fenced block, with the language its fence names.
  isCode: boolean;
  language?: string;
}

const FENCE = /^\s*(`{3,}|~{3,})\s*([\w+#.-]*)[^`]*$/;

// As long as the fence that opened it, or longer.
function isClosing(line: string, mark: string): boolean {
  const text = line.trim();
  return text.length >= mark.length && [...text].every((c) => c === mark[0]);
}

// An option's preview as runs of plain text and fenced code. It's Markdown to
// the agent, but nearly always a mockup drawn in characters, whose spacing
// rendering it would lose; so all but the fences stays as written.
export function previewSegments(preview: string): PreviewSegment[] {
  const segments: PreviewSegment[] = [];
  let lines: string[] = [];
  let fence: { mark: string; language?: string } | null = null;
  const flush = () => {
    const text = lines.join("\n");
    lines = [];
    // The blank lines around a fence are the fence's.
    const shown = fence ? text : text.replace(/^(\s*\n)+|\s+$/g, "");
    if (shown.trim()) {
      segments.push({
        text: shown,
        isCode: fence !== null,
        ...(fence?.language ? { language: fence.language } : {}),
      });
    }
  };
  for (const line of preview.split(/\r?\n/)) {
    if (fence) {
      if (!isClosing(line, fence.mark)) {
        lines.push(line);
        continue;
      }
      flush();
      fence = null;
      continue;
    }
    const opening = FENCE.exec(line);
    if (!opening) {
      lines.push(line);
      continue;
    }
    flush();
    fence = { mark: opening[1], language: opening[2] || undefined };
  }
  flush();
  return segments;
}
