import { FilesScreen } from "@ai-leash/ui/mobile";
import { connectAgain, connectionOf } from "./connection";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { useCheckoutOwner, useMentionFile } from "./useCheckout";
import { useFiles, whyNoFiles } from "./useFiles";
import type { ComputerLists } from "./useLists";
import {
  type FilesScreenRef,
  goBack,
  openScreen,
  replaceScreen,
} from "./useScreen";

/** A checkout's files, on the computer the app is on. Key it by whose that
 * is. */
export function Files({
  link,
  computer,
  current,
  lists,
  screen: { filesOf, isMenuOpen = false },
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
      onOpen={(path) => {
        const next = { fileOf: filesOf, path };
        if (isMenuOpen) replaceScreen(next);
        else openScreen(next);
      }}
      isMenuOpen={isMenuOpen}
      onMenuOpenChange={(isOpen) => {
        if (isOpen) openScreen({ filesOf, isMenuOpen: true });
        else if (isMenuOpen) goBack();
      }}
      onMention={mention && (({ mentionPath }) => mention(mentionPath))}
      onBack={goBack}
      onRetry={link.retryNow}
      onConnect={() => connectAgain(link, current)}
    />
  );
}
