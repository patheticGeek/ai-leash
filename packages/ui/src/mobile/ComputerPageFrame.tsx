import { VStack } from "@astryxdesign/core/Stack";
import type { ReactNode } from "react";
import { ConnectionBanner } from "./ConnectionBanner";
import type { ComputerPageProps } from "./computerPages";
import { ErrorBanner } from "./ErrorBanner";
import { MobileScreen } from "./MobileScreen";
import { PhoneNote } from "./PhoneRows";

// A page of one computer's settings: whose it is under the title, then why
// nothing can be changed there, if that's so.
export function ComputerPageFrame({
  title,
  titleEnd,
  description,
  connection,
  onRetry,
  onConnect,
  cannotWrite,
  error,
  onDismissError,
  onBack,
  children,
}: ComputerPageProps & {
  title: string;
  titleEnd?: ReactNode;
  // The desktop's line under the panel's name.
  description?: string;
  children: ReactNode;
}) {
  return (
    <MobileScreen
      title={title}
      titleEnd={titleEnd}
      subtitle={connection.hostName}
      onBack={onBack}
      padding={0}
    >
      <ConnectionBanner
        connection={connection}
        onRetry={onRetry}
        onConnect={onConnect}
      />
      {error && <ErrorBanner message={error} onDismiss={onDismissError} />}
      <VStack gap={2} paddingBlock={2}>
        {description && <PhoneNote>{description}</PhoneNote>}
        {cannotWrite && <PhoneNote>{cannotWrite}</PhoneNote>}
        {children}
      </VStack>
    </MobileScreen>
  );
}
