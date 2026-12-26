import type { BoardEpic, EpicPatch } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Token } from "@astryxdesign/core/Token";
import {
  Archive,
  ArchiveRestore,
  Layers,
  Palette,
  Plus,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { EpicToken } from "../board/TaskMeta";
import { EPIC_COLORS } from "../board/taskColors";
import { PanelEmptyState } from "../panels/PanelStates";
import type { BoardSheet } from "./boardSheets";
import { PhoneDivider, PhoneNote, PhoneRows, RadioRows } from "./PhoneRows";
import { type OnSheetChange, PhoneSheet, SheetForm } from "./PhoneSheet";
import { useLastShown } from "./useLastShown";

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

type EpicPage = Extract<BoardSheet, `epic${string}`>;

export interface EpicsSheetProps extends EpicActions {
  // Whichever is open on the board: closed when it's none of its pages.
  sheet: BoardSheet | null;
  onSheetChange: OnSheetChange<EpicPage>;
  epics: readonly BoardEpic[];
  // Why they can only be looked at.
  cannotChange?: string;
}

const isEpicPage = (sheet: BoardSheet | null): sheet is EpicPage =>
  sheet?.startsWith("epic") ?? false;

const colourOf = (epic: BoardEpic) =>
  EPIC_COLORS.find(({ hex }) => hex === epic.color.toLowerCase());

// A board's epics. Each has a page to rename, recolour, archive or delete it.
export function EpicsSheet({
  sheet,
  onSheetChange,
  epics,
  cannotChange,
  isWorking,
  error,
  onCreate,
  onUpdate,
  onDelete,
}: EpicsSheetProps) {
  const open = isEpicPage(sheet) ? sheet : null;
  const shown = useLastShown(open);
  const [epicId, setEpicId] = useState<string | null>(null);
  // Deleted meanwhile, its pages are the list again.
  const epic = epics.find((e) => e.id === epicId);
  const page = epic && shown ? shown : "epics";
  const back = () => onSheetChange(null);
  const { title, content } = (() => {
    if (!epic || page === "epics") {
      return {
        title: "Epics",
        content: (
          <List
            epics={epics}
            cannotChange={cannotChange}
            isWorking={isWorking}
            onCreate={onCreate}
            onOpen={(id) => {
              setEpicId(id);
              onSheetChange("epic");
            }}
          />
        ),
      };
    }
    if (page === "epic-colour") {
      return {
        title: "Colour",
        content: (
          <RadioRows
            label="Colour"
            rows={EPIC_COLORS.map(({ hex, name, token }) => ({
              value: hex,
              name,
              title: <Token label={name} color={token} />,
            }))}
            value={epic.color.toLowerCase()}
            onChange={(color) => {
              void onUpdate(epic.id, { color });
              back();
            }}
          />
        ),
      };
    }
    if (page === "epic-delete") {
      return {
        title: `Delete “${epic.title}”?`,
        content: (
          <>
            <PhoneNote>Its tasks stay, without an epic.</PhoneNote>
            <SheetForm>
              <HStack gap={2}>
                <Button
                  variant="secondary"
                  size="lg"
                  width="100%"
                  label="Keep it"
                  onClick={back}
                />
                <Button
                  variant="destructive"
                  size="lg"
                  width="100%"
                  label="Delete epic"
                  isDisabled={isWorking}
                  onClick={async () => {
                    if (await onDelete(epic.id)) onSheetChange(null, true);
                  }}
                />
              </HStack>
            </SheetForm>
          </>
        ),
      };
    }
    return {
      title: epic.title,
      content: (
        <EditEpic
          key={epic.id}
          epic={epic}
          isWorking={isWorking}
          onUpdate={onUpdate}
          onOpen={onSheetChange}
        />
      ),
    };
  })();
  return (
    <PhoneSheet
      isOpen={open !== null}
      onClose={() => onSheetChange(null, true)}
      title={title}
      onBack={back}
      isForm={page === "epics" || page === "epic"}
      top={
        page === "epics" && (
          <Text type="supporting" color="secondary">
            Group related tasks. Deleting an epic keeps its tasks.
          </Text>
        )
      }
    >
      {error && (
        <SheetForm>
          <Banner
            status="error"
            collapsible={false}
            title="Couldn't change the epics"
            description={error}
          />
        </SheetForm>
      )}
      {content}
    </PhoneSheet>
  );
}

function List({
  epics,
  cannotChange,
  isWorking,
  onCreate,
  onOpen,
}: Pick<
  EpicsSheetProps,
  "epics" | "cannotChange" | "isWorking" | "onCreate"
> & { onOpen: (epicId: string) => void }) {
  const [title, setTitle] = useState("");
  const name = title.trim();
  return (
    <>
      {epics.length === 0 ? (
        <PanelEmptyState
          icon={Layers}
          title="No epics yet"
          description="Add one below, then pick it on a task."
        />
      ) : (
        <PhoneRows
          label="Epics"
          rows={epics.map((epic) => ({
            id: epic.id,
            label: epic.isArchived ? `${epic.title}, archived` : epic.title,
            title: <EpicToken epic={epic} size="md" />,
            value: epic.isArchived ? "Archived" : undefined,
            isDisabled: cannotChange !== undefined,
            hasChevron: !cannotChange,
          }))}
          onActivate={onOpen}
        />
      )}
      {cannotChange ? (
        <PhoneNote>{cannotChange}</PhoneNote>
      ) : (
        <>
          <PhoneDivider />
          <SheetForm
            onSubmit={async () => {
              if (name && !isWorking && (await onCreate(name))) setTitle("");
            }}
          >
            <TextInput
              label="New epic"
              width="100%"
              value={title}
              onChange={setTitle}
            />
            <Button
              type="submit"
              variant="primary"
              size="lg"
              width="100%"
              label="Add epic"
              icon={<Plus size={20} />}
              isDisabled={!name || isWorking}
            />
          </SheetForm>
        </>
      )}
    </>
  );
}

function EditEpic({
  epic,
  isWorking,
  onUpdate,
  onOpen,
}: Pick<EpicActions, "isWorking" | "onUpdate"> & {
  epic: BoardEpic;
  onOpen: (page: EpicPage) => void;
}) {
  const [title, setTitle] = useState(epic.title);
  const name = title.trim();
  const isNew = name !== "" && name !== epic.title;
  const colour = colourOf(epic);
  return (
    <>
      <SheetForm
        onSubmit={() => {
          if (isNew && !isWorking) void onUpdate(epic.id, { title: name });
        }}
      >
        <TextInput
          label="Name"
          width="100%"
          value={title}
          onChange={setTitle}
        />
        {isNew && (
          <Button
            type="submit"
            variant="primary"
            size="lg"
            width="100%"
            label="Rename"
            isDisabled={isWorking}
          />
        )}
      </SheetForm>
      <PhoneDivider />
      <PhoneRows
        label="Epic actions"
        rows={[
          {
            id: "colour",
            label: colour ? `Colour: ${colour.name}` : "Colour",
            title: "Colour",
            icon: Palette,
            endContent: colour ? (
              <Token label={colour.name} color={colour.token} />
            ) : (
              <Text color="secondary">Its own</Text>
            ),
            hasChevron: true,
            isDisabled: isWorking,
          },
          {
            id: "archive",
            label: epic.isArchived ? "Unarchive" : "Archive",
            description: epic.isArchived
              ? undefined
              : "Can't be picked for new tasks",
            icon: epic.isArchived ? ArchiveRestore : Archive,
            isDisabled: isWorking,
          },
          {
            id: "delete",
            label: "Delete epic",
            icon: Trash2,
            isDestructive: true,
            isDisabled: isWorking,
          },
        ]}
        onActivate={(id) => {
          if (id === "colour") onOpen("epic-colour");
          else if (id === "delete") onOpen("epic-delete");
          else void onUpdate(epic.id, { isArchived: !epic.isArchived });
        }}
      />
    </>
  );
}
