import type { BoardEpic, EpicPatch } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Token } from "@astryxdesign/core/Token";
import {
  Archive,
  ArchiveRestore,
  ChevronRight,
  Layers,
  Plus,
  Trash2,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import { EpicToken } from "../board/TaskMeta";
import { EPIC_COLORS } from "../board/taskColors";
import { PanelRows } from "../panels/PanelRows";
import { PanelEmptyState } from "../panels/PanelStates";
import { CheckRows } from "./CheckRows";
import { SheetPart } from "./SheetPart";

export interface EpicActions {
  // The computer is at one of these.
  isWorking: boolean;
  // Why the last one wasn't done.
  error: string | null;
  // Each resolves with whether it was done.
  onCreate: (title: string) => Promise<boolean>;
  onUpdate: (epicId: string, patch: EpicPatch) => Promise<boolean>;
  onDelete: (epicId: string) => Promise<boolean>;
}

export interface EpicsSheetProps extends EpicActions {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  epics: readonly BoardEpic[];
  // Why they can only be looked at.
  cannotChange?: string;
}

// A board's epics. One of them opens in the list's place, to rename, recolour,
// archive or delete it.
export function EpicsSheet({
  isOpen,
  onOpenChange,
  ...content
}: EpicsSheetProps) {
  return (
    <BottomSheet
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      label="Epics"
      purpose="form"
      height="hug"
    >
      {/* It begins with the list each time. */}
      {isOpen && <Epics {...content} />}
    </BottomSheet>
  );
}

function Epics({
  epics,
  cannotChange,
  ...actions
}: Omit<EpicsSheetProps, "isOpen" | "onOpenChange">) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const { isWorking, error, onCreate } = actions;
  const open = epics.find((e) => e.id === openId);
  const problem = error && (
    <Banner
      status="error"
      collapsible={false}
      title="Couldn't change the epics"
      description={error}
    />
  );
  if (open) {
    return (
      <VStack gap={4}>
        {problem}
        <EditEpic
          key={open.id}
          epic={open}
          {...actions}
          onClose={() => setOpenId(null)}
        />
      </VStack>
    );
  }
  return (
    <VStack gap={4}>
      <VStack gap={0}>
        <Text type="label">Epics</Text>
        <Text type="supporting" color="secondary">
          Group related tasks.
        </Text>
      </VStack>
      {problem}
      {epics.length === 0 ? (
        <PanelEmptyState
          icon={Layers}
          title="No epics yet"
          description="Add one, then pick it on a task."
        />
      ) : (
        <PanelRows
          label="Epics"
          isInset={false}
          rows={epics.map((epic) => ({
            id: epic.id,
            label: epic.isArchived ? `${epic.title}, archived` : epic.title,
            title: <EpicToken epic={epic} size="md" />,
            isDisabled: cannotChange !== undefined,
            endContent: (
              <HStack gap={2} align="center">
                {epic.isArchived && (
                  <Text type="supporting" color="secondary">
                    Archived
                  </Text>
                )}
                {!cannotChange && (
                  <Icon icon={ChevronRight} size="sm" color="secondary" />
                )}
              </HStack>
            ),
          }))}
          onActivate={setOpenId}
        />
      )}
      {cannotChange ? (
        <Text type="supporting" color="secondary">
          {cannotChange}
        </Text>
      ) : (
        <HStack
          as="form"
          gap={2}
          align="center"
          onSubmit={async (e: FormEvent) => {
            e.preventDefault();
            if (!title.trim() || isWorking) return;
            if (await onCreate(title.trim())) setTitle("");
          }}
        >
          <StackItem size="fill">
            <TextInput
              label="New epic"
              isLabelHidden
              size="lg"
              width="100%"
              placeholder="New epic"
              value={title}
              onChange={setTitle}
            />
          </StackItem>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            label="Add"
            icon={<Icon icon={Plus} size="sm" />}
            isDisabled={!title.trim() || isWorking}
          />
        </HStack>
      )}
    </VStack>
  );
}

function EditEpic({
  epic,
  isWorking,
  onUpdate,
  onDelete,
  onClose,
}: Omit<EpicActions, "error" | "onCreate"> & {
  epic: BoardEpic;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(epic.title);
  const [isDeleting, setIsDeleting] = useState(false);
  const name = title.trim();
  const isNew = name !== "" && name !== epic.title;
  if (isDeleting) {
    return (
      <VStack gap={4}>
        <VStack gap={1}>
          <Text type="label">Delete “{epic.title}”?</Text>
          <Text color="secondary">Its tasks stay, without an epic.</Text>
        </VStack>
        <HStack gap={2} hAlign="end">
          <Button
            variant="secondary"
            size="lg"
            label="Keep it"
            onClick={() => setIsDeleting(false)}
          />
          <Button
            variant="destructive"
            size="lg"
            label="Delete epic"
            isDisabled={isWorking}
            onClick={async () => {
              if (await onDelete(epic.id)) onClose();
            }}
          />
        </HStack>
      </VStack>
    );
  }
  return (
    <VStack gap={4}>
      <VStack
        as="form"
        gap={2}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (isNew && !isWorking) void onUpdate(epic.id, { title: name });
        }}
      >
        <TextInput
          label="Name"
          size="lg"
          width="100%"
          value={title}
          onChange={setTitle}
        />
        {isNew && (
          <Button
            type="submit"
            variant="primary"
            size="lg"
            label="Rename"
            isDisabled={isWorking}
          />
        )}
      </VStack>
      <SheetPart label="Colour">
        <ColourRows
          value={epic.color}
          onChange={(color) => void onUpdate(epic.id, { color })}
        />
      </SheetPart>
      <PanelRows
        label="Epic actions"
        isInset={false}
        rows={[
          {
            id: "archive",
            label: epic.isArchived ? "Unarchive" : "Archive",
            description: epic.isArchived
              ? undefined
              : "Can't be picked for new tasks",
            startContent: (
              <Icon
                icon={epic.isArchived ? ArchiveRestore : Archive}
                color="secondary"
              />
            ),
            isDisabled: isWorking,
          },
          {
            id: "delete",
            label: "Delete epic",
            startContent: <Icon icon={Trash2} color="error" />,
            isDisabled: isWorking,
          },
        ]}
        onActivate={(id) => {
          if (id === "delete") setIsDeleting(true);
          else void onUpdate(epic.id, { isArchived: !epic.isArchived });
        }}
      />
      <Button variant="secondary" size="lg" label="Done" onClick={onClose} />
    </VStack>
  );
}

const ColourRows = ({
  value,
  onChange,
}: {
  value: string;
  onChange: (hex: string) => void;
}) => (
  <CheckRows
    label="Colour"
    rows={EPIC_COLORS.map(({ hex, name, token }) => ({
      value: hex,
      name,
      title: <Token label={name} color={token} />,
    }))}
    value={value.toLowerCase()}
    onChange={onChange}
  />
);
