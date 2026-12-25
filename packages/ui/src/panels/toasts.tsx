import type { PairRequest } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/Stack";
import { useToast } from "@astryxdesign/core/Toast";

// Astryx's toast, for the app's containers, which import no Astryx.

// A phone asks to connect: stays up until the user picks Show or closes it, or
// the app takes it down with the returned function.
export function useConnectRequestToast(): (
  request: PairRequest,
  onShow: () => void,
) => () => void {
  const showToast = useToast();
  return ({ id, name }, onShow) => {
    const dismiss = showToast({
      uniqueID: `connect-request-${id}`,
      isAutoHide: false,
      body: `${name} is trying to connect`,
      endContent: (
        <Button
          variant="primary"
          size="sm"
          label="Show"
          onClick={() => {
            dismiss();
            onShow();
          }}
        />
      ),
    });
    return dismiss;
  };
}

// Asks before a file outside the thread's checkout opens in another app: a
// toast naming it, which stays up until the user picks Open or Cancel.
export function useOpenOutsideToast(): (
  path: string,
  onOpen: () => void,
) => void {
  const askToOpen = useAskToOpenToast();
  return (path, onOpen) =>
    askToOpen(
      `This file is outside the thread's checkout and will open in another app: ${path}`,
      onOpen,
    );
}

/** Asks before a link on a project page opens outside the app. */
export function useOpenSiteToast(): (url: string, onOpen: () => void) => void {
  const askToOpen = useAskToOpenToast();
  return (url, onOpen) =>
    askToOpen(`This link will open in another app: ${url}`, onOpen);
}

// Stays up until they pick.
function useAskToOpenToast(): (body: string, onOpen: () => void) => void {
  const showToast = useToast();
  return (body, onOpen) => {
    const dismiss = showToast({
      uniqueID: "markdown-link-external",
      isAutoHide: false,
      body,
      endContent: (
        <HStack gap={1}>
          <Button
            variant="primary"
            size="sm"
            label="Open"
            onClick={() => {
              dismiss();
              onOpen();
            }}
          />
          <Button
            variant="secondary"
            size="sm"
            label="Cancel"
            onClick={() => dismiss()}
          />
        </HStack>
      ),
    });
  };
}
