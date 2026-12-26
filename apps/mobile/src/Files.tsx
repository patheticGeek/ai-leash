import { FilesScreen } from "@ai-leash/ui/mobile";
import { connectAgain, connectionOf } from "./connection";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { useCheckoutOwner, useMentionFile } from "./useCheckout";
import { useFiles, whyNoFiles } from "./useFiles";
import type { ComputerLists } from "./useLists";
import { type FilesScreenRef, goBack, openScreen } from "./useScreen";

/** A checkout's files, on the computer the app is on. Key it by whose that
 * is. */
export function Files({
  link,
  computer,
  current,
  lists,
  screen: { filesOf },
}: {
  link: HostLink;
  computer: ComputerHost;
  current: ComputerLink;
  lists: ComputerLists;
  screen: FilesScreenRef;
}) {
  const owner = useCheckoutOwner(lists, filesOf);
  const files = useFiles(computer, current, filesOf);
  const mention = useMentionFile(computer, current, owner);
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
