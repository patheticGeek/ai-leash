import {
  type DiffSourceKind,
  isDiffSourceKind,
} from "@ai-leash/core/workspace";
import { DiffPanel, NoDiffPanel } from "@ai-leash/ui/panels";
import { useQuery } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";
import { qk } from "../../data/keys";
import { mediaTypeFor } from "../../lib/fileKinds";
import { LS_KEYS } from "../../lib/localStorageKeys";
import { api } from "../../lib/tauriApi";
import { useActiveCheckoutPath } from "../../lib/useActiveCheckoutPath";
import { useAppStore } from "../../store";
import { localStorageJson } from "../../store/localStorageJson";

function Diff({ checkoutPath }: { checkoutPath: string }) {
  const openFile = useAppStore((s) => s.openFile);
  const [source, setSource] = useState<DiffSourceKind>(() => {
    const saved = localStorageJson.read<unknown>(LS_KEYS.diffSource, null);
    return isDiffSourceKind(saved) ? saved : "uncommitted";
  });
  // The selector shows a pick at once; the (possibly large) list for it
  // renders behind, interruptibly, so the click never waits on it.
  const shownSource = useDeferredValue(source);
  const diff = useQuery({
    queryKey: qk.gitDiff(checkoutPath, shownSource),
    queryFn: () => api.gitDiff(checkoutPath, { kind: shownSource }),
  });
  return (
    <DiffPanel
      checkoutPath={checkoutPath}
      source={source}
      shownSource={shownSource}
      onSourceChange={(next) => {
        setSource(next);
        localStorageJson.write(LS_KEYS.diffSource, next);
      }}
      diff={diff.data}
      error={diff.isError ? diff.error : undefined}
      onRetry={() => void diff.refetch()}
      // A binary file opens only if it's an image or PDF.
      canOpenFile={(file) => !file.isBinary || !!mediaTypeFor(file.path)}
      onOpenFile={(path, name) => void openFile(path, name)}
    />
  );
}

// The side panel's Diff tab: what changed in the focused thread's checkout
// (primary or worktree, like Files), in `DiffPanel`. Refreshes with the Files
// tab's git status (`useGitStatusInvalidator`).
export default function DiffTab() {
  const checkoutPath = useActiveCheckoutPath();
  if (!checkoutPath) return <NoDiffPanel />;
  return <Diff key={checkoutPath} checkoutPath={checkoutPath} />;
}
