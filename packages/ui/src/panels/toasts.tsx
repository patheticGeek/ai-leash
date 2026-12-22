import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/Stack";
import { useToast } from "@astryxdesign/core/Toast";

// Astryx's toast, for the app's containers, which import no Astryx.
export { useToast };

// Asks before a file outside the thread's checkout opens in another app: a
// toast naming it, which stays up until the user picks Open or Cancel.
export function useOpenOutsideToast(): (
  path: string,
  onOpen: () => void,
) => void {
  const showToast = useToast();
  return (path, onOpen) => {
    const dismiss = showToast({
      uniqueID: "markdown-link-external",
      isAutoHide: false,
      body: `This file is outside the thread's checkout and will open in another app: ${path}`,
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
