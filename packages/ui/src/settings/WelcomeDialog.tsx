import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Layout, LayoutContent, LayoutFooter } from "@astryxdesign/core/Layout";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { WelcomeFeatures } from "./WelcomeFeatures";

// First launch with an agent that already works: nothing to set up, so just
// the features (`OnboardingDialog` is the setup). The button, × and Esc all
// close it; a stray click outside doesn't, since it only shows once.
export function WelcomeDialog({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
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
            subtitle="A few things worth knowing."
            onOpenChange={onClose}
          />
        }
        content={
          <LayoutContent>
            {/* With the header's padding, the same space as below the list. */}
            <VStack paddingBlockStart={4}>
              <WelcomeFeatures />
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack hAlign="end">
              <Button variant="primary" label="Got it" onClick={onClose} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
