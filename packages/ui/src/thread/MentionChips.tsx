import type { InlineMention, InlineTabMention } from "@ai-leash/core/text";
import { HStack } from "@astryxdesign/core/Stack";
import { Token } from "@astryxdesign/core/Token";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { FileText, Folder } from "lucide-react";
import { useContext } from "react";
import { useUiHost } from "../host";
import TabMentionChip from "./TabMentionChip";
import { ThreadMentionById } from "./ThreadMentionChip";
import { ThreadSurfaceContext } from "./threadSurface";

const styles = stylex.create({
  // Sits in a line of message text (a review's `### 1. @path:12-18`
  // heading, say), centred on it rather than on its baseline.
  inline: { verticalAlign: "middle" },
  row: { marginBlockStart: spacingVars["--spacing-2"] },
});

function lineSuffix({ startLine, endLine }: InlineMention): string {
  if (startLine === undefined) return "";
  return startLine === endLine ? `:${startLine}` : `:${startLine}-${endLine}`;
}

// One mentioned file or folder (paths are relative to the thread's checkout,
// `ThreadSurface.checkoutPath`; a folder's ends in "/"): its name
// and lines, its full path in the tooltip. A file's opens it through the
// host (`openPath`), at its lines when it has them; a folder's is just shown.
export function MentionToken({
  mention,
  isInline = false,
}: {
  mention: InlineMention;
  isInline?: boolean;
}) {
  const { checkoutPath } = useContext(ThreadSurfaceContext);
  const { openPath } = useUiHost();
  const { path, startLine, endLine } = mention;
  const isDir = path.endsWith("/");
  const name = path.replace(/\/$/, "").split("/").pop() ?? path;
  return (
    <Tooltip content={path} delay={400}>
      <Token
        size="sm"
        label={`${isDir ? `${name}/` : name}${lineSuffix(mention)}`}
        icon={isDir ? <Folder size={12} /> : <FileText size={12} />}
        description={isDir ? `Mentioned folder ${path}` : `Open ${path}`}
        onClick={
          checkoutPath !== null && !isDir
            ? () =>
                openPath(
                  checkoutPath ? `${checkoutPath}/${path}` : path,
                  startLine,
                  endLine,
                )
            : undefined
        }
        xstyle={isInline ? styles.inline : undefined}
      />
    </Tooltip>
  );
}

// The files a sent message `@`-mentioned (`TextEntry.mentions`), the threads it
// mentioned (`threads`, full ids) and its terminals and Browser tabs (`tabs`)
// that its text doesn't show inline as a badge (`ThreadEntry`; a token inside
// code, say), as chips under it — normally none.
export default function MentionChips({
  mentions,
  threads = [],
  tabs = [],
}: {
  mentions: InlineMention[];
  threads?: string[];
  tabs?: InlineTabMention[];
}) {
  return (
    <HStack gap={1} wrap="wrap" xstyle={styles.row}>
      {mentions.map((mention) => (
        <MentionToken key={mention.path} mention={mention} />
      ))}
      {threads.map((id) => (
        <ThreadMentionById key={id} id={id} />
      ))}
      {tabs.map((mention) => (
        <TabMentionChip
          key={`${mention.tab}:${mention.handle}`}
          mention={mention}
        />
      ))}
    </HStack>
  );
}
