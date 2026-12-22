import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import {
  HStack,
  Layout,
  LayoutContent,
  LayoutFooter,
} from "@astryxdesign/core/Layout";
import { TextInput } from "@astryxdesign/core/TextInput";
import { type FormEvent, useState } from "react";
import { useAppStore, type WorkspaceTab } from "../../store";

// Names a terminal tab (double-click it, or "Rename terminal…" on its
// context menu). The name sticks over any title the shell sets; saving it
// empty brings the automatic title back. Opened through the store's
// `renamingTabId`, so either tab strip can ask for it.
export default function TerminalRenameDialog() {
  const tabId = useAppStore((s) => s.renamingTabId);
  const tab = useAppStore((s) =>
    tabId
      ? [...s.threadTabs, ...s.panelTabs].find((t) => t.id === tabId)
      : undefined,
  );
  const setRenamingTabId = useAppStore((s) => s.setRenamingTabId);
  return (
    <Dialog
      isOpen={!!tab}
      width={384}
      onOpenChange={(open) => {
        if (!open) setRenamingTabId(null);
      }}
    >
      {tab && (
        <RenameForm
          key={tab.id}
          tab={tab}
          onDone={() => setRenamingTabId(null)}
        />
      )}
    </Dialog>
  );
}

function RenameForm({
  tab,
  onDone,
}: {
  tab: WorkspaceTab;
  onDone: () => void;
}) {
  const renameTab = useAppStore((s) => s.renameTab);
  const [name, setName] = useState(tab.userTitle ?? "");
  const automatic = tab.title || tab.label;

  function save(e: FormEvent) {
    e.preventDefault();
    renameTab(tab.id, name.trim() || null);
    onDone();
  }

  return (
    <Layout
      header={
        <DialogHeader
          title="Rename terminal"
          subtitle="Leave it empty to use the title the shell sets."
          onOpenChange={(open) => {
            if (!open) onDone();
          }}
        />
      }
      content={
        <LayoutContent>
          <HStack as="form" id="terminal-rename" onSubmit={save}>
            <TextInput
              label="Name"
              isLabelHidden
              width="100%"
              value={name}
              onChange={setName}
              placeholder={automatic}
              data-autofocus
            />
          </HStack>
        </LayoutContent>
      }
      footer={
        <LayoutFooter>
          <HStack gap={2} hAlign="end">
            <Button variant="ghost" label="Cancel" onClick={onDone} />
            <Button
              type="submit"
              form="terminal-rename"
              variant="primary"
              label="Rename"
            />
          </HStack>
        </LayoutFooter>
      }
    />
  );
}
