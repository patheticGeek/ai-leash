import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { VStack } from "@astryxdesign/core/Stack";
import {
  colorVars,
  radiusVars,
  shadowVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { ExternalLink, FileQuestion } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { mediaTypeFor } from "../../../lib/fileKinds";
import { api } from "../../../lib/tauriApi";
import { useAppStore } from "../../../store";
import ImageView from "../../../ui/ImageView";
import PdfView from "../../../ui/PdfView";
import { PanelEmptyState, PanelErrorState } from "./PanelListState";

const styles = stylex.create({
  host: {
    position: "relative",
    height: "100%",
    minHeight: 0,
    overflow: "hidden",
  },
  // Top-right, where a Markdown or SVG file's Preview/Source switch sits.
  corner: {
    position: "absolute",
    top: spacingVars["--spacing-2"],
    right: spacingVars["--spacing-4"],
    zIndex: 1,
    backgroundColor: colorVars["--color-background-popover"],
    borderRadius: radiusVars["--radius-element"],
    boxShadow: shadowVars["--shadow-low"],
  },
});

type Loaded =
  | { status: "loading" }
  | { status: "error"; error: unknown }
  | { status: "ready"; bytes: Uint8Array; url: string };

function useOpenExternally(path: string) {
  const sessionId = useAppStore((s) => s.activeSessionId);
  return () => void api.openFileExternally(sessionId, path).catch(() => {});
}

function OpenExternallyButton({ path }: { path: string }) {
  const openExternally = useOpenExternally(path);
  return (
    <Button
      label="Open in default app"
      tooltip="Open in default app"
      variant="ghost"
      size="sm"
      isIconOnly
      icon={<Icon icon={ExternalLink} size="sm" />}
      onClick={openExternally}
    />
  );
}

/** An image or PDF file's tab: reads the file's bytes (confined to the
 * checkout, like the editor's reads) and shows them in `ImageView` or
 * `PdfView`, reading them again when the file changes on disk (the open
 * file's `version`, bumped by `reloadChangedFiles`). */
export default function MediaFileTab({ path }: { path: string }) {
  const sessionId = useAppStore((s) => s.activeSessionId);
  const name = path.split(/[\\/]/).pop() ?? path;
  const version = useAppStore(
    (s) => s.openFiles.find((f) => f.path === path)?.version ?? 0,
  );
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const type = mediaTypeFor(path);
  const mime = type?.mime ?? "application/octet-stream";

  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` and `attempt` are re-read triggers
  useEffect(() => {
    let isCurrent = true;
    let url: string | null = null;
    api.readFileBytes(sessionId, path).then(
      (buffer) => {
        if (!isCurrent) return;
        const bytes = new Uint8Array(buffer);
        url = URL.createObjectURL(new Blob([bytes], { type: mime }));
        setLoaded({ status: "ready", bytes, url });
      },
      (error: unknown) => {
        if (isCurrent) setLoaded({ status: "error", error });
      },
    );
    return () => {
      isCurrent = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [sessionId, path, mime, version, attempt]);

  let body: ReactNode;
  if (loaded.status === "loading") {
    body = (
      <VStack padding={4} hAlign="center">
        <Skeleton width={280} height={200} />
      </VStack>
    );
  } else if (loaded.status === "error") {
    body = (
      <PanelErrorState
        title={`Couldn't open ${name}`}
        error={loaded.error}
        onRetry={() => {
          setLoaded({ status: "loading" });
          setAttempt((n) => n + 1);
        }}
      />
    );
  } else if (type?.kind === "pdf") {
    body = <PdfView data={loaded.bytes} name={name} />;
  } else {
    body = (
      <ImageView src={loaded.url} alt={name} byteSize={loaded.bytes.length} />
    );
  }

  return (
    <VStack xstyle={styles.host}>
      {body}
      <VStack xstyle={styles.corner}>
        <OpenExternallyButton path={path} />
      </VStack>
    </VStack>
  );
}

/** A file that's neither text nor an image or PDF: say so calmly instead of
 * showing its bytes as garbage text. */
export function BinaryFileTab({ path }: { path: string }) {
  const openExternally = useOpenExternally(path);
  return (
    <PanelEmptyState
      icon={FileQuestion}
      title="Binary file"
      description="This file isn't text, so it can't be shown here."
      action={
        <Button
          label="Open in default app"
          size="sm"
          icon={<Icon icon={ExternalLink} size="sm" />}
          onClick={openExternally}
        />
      }
    />
  );
}
