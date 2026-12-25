import { FilesScreen } from "@ai-leash/ui/mobile";
import { connectAgain, connectionOf } from "./connection";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { useCheckoutOwner, useMentionFile } from "./useCheckout";
import { useFiles, whyNoFiles } from "./useFiles";
import { type FilesScreenRef, goBack, openScreen } from "./useScreen";

/** A checkout's files, on the computer the app is on. Key it by whose that
 * is. */
export function Files({
  link,
  host,
  current,
  screen: { filesOf },
}: {
  link: HostLink;
  host: ThreadHost;
  current: ComputerLink;
  screen: FilesScreenRef;
}) {
  const owner = useCheckoutOwner(host, current, filesOf);
  const files = useFiles(host, current, filesOf, owner.version);
  const mention = useMentionFile(host, current, owner);
  return (
    <FilesScreen
      connection={connectionOf(current)}
      subtitle={owner.title}
      cannotOpen={whyNoFiles(current)}
      {...files}
      onOpen={(path) => openScreen({ fileOf: filesOf, path })}
      onMention={mention && (({ mentionPath }) => mention(mentionPath))}
      onBack={goBack}
      onRetry={link.retryNow}
      onConnect={() => connectAgain(link, current)}
    />
  );
}
