import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Layout, LayoutContent, LayoutFooter } from "@astryxdesign/core/Layout";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { WelcomeFeatures, type WelcomeTry } from "./WelcomeFeatures";

// First launch with an agent that already works: nothing to set up, so just
// things to try (`OnboardingDialog` is the setup). Skip, × and Esc all close
// it; a stray click outside doesn't, since it only shows once.
export function WelcomeDialog({
  isOpen,
  onTry,
  onClose,
}: {
  isOpen: boolean;
  /** A card's button; closing is up to the caller. */
  onTry: (feature: WelcomeTry) => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      isOpen={isOpen}
      purpose="form"
      width={640}
      maxHeight="calc(100dvh - 2rem)"
      onOpenChange={onClose}
    >
      <Layout
        header={
          <DialogHeader
            title="Welcome to AI Leash"
            subtitle="Pick something to try."
            onOpenChange={onClose}
          />
        }
        content={
          <LayoutContent>
            {/* With the header's padding, the same space as below the list. */}
            <VStack paddingBlockStart={4}>
              <WelcomeFeatures onTry={onTry} />
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack hAlign="end">
              <Button variant="ghost" label="Skip for now" onClick={onClose} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
