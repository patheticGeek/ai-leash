import {
  columnTasks,
  type EpicState,
  epicProgress,
  epicState,
  progressText,
} from "@ai-leash/core/board";
import { formatRelativeAge } from "@ai-leash/core/text";
import type { BoardEpic, BoardTask, EpicPatch } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { HStack, StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Token } from "@astryxdesign/core/Token";
import {
  Check,
  CirclePause,
  CirclePlay,
  Eye,
  Layers,
  Palette,
  Plus,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { EpicProgressBar } from "../board/EpicProgressBar";
import { EpicToken } from "../board/TaskMeta";
import { EPIC_COLORS } from "../board/taskColors";
import { useUiHost } from "../host";
import { PanelEmptyState } from "../panels/PanelStates";
import type { BoardSheet } from "./boardSheets";
import {
  PhoneDivider,
  PhoneNote,
  PhoneRows,
  PhoneSection,
  RadioRows,
} from "./PhoneRows";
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
  // The board's, those of parked epics too.
  tasks: readonly BoardTask[];
  // Those of an epic in Review. Left out when the computer can't finish several
  // at once.
  onFinishTasks?: (epic: BoardEpic, tasks: BoardTask[]) => void;
  onShowOnly: (epicId: string) => void;
  onNewTask: (epicId: string) => void;
  // Why they can only be looked at.
  cannotChange?: string;
}

const isEpicPage = (sheet: BoardSheet | null): sheet is EpicPage =>
  sheet?.startsWith("epic") ?? false;

// Those something happened to last come first.
const epicsBy = (state: EpicState, epics: readonly BoardEpic[]) =>
  epics
    .filter((epic) => epicState(epic) === state)
    .toSorted((a, b) => (b.lastChangeAt ?? 0) - (a.lastChangeAt ?? 0));

const colourOf = (epic: BoardEpic) =>
  EPIC_COLORS.find(({ hex }) => hex === epic.color.toLowerCase());

// A board's epics: those on it, the parked and the finished ones. Each has a
// page, with how far it is and what the desktop's Epics window has for it.
export function EpicsSheet({
  sheet,
  onSheetChange,
  epics,
  tasks,
  cannotChange,
  onFinishTasks,
  onShowOnly,
  onNewTask,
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
            tasks={tasks}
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
        <EpicPageContent
          epic={epic}
          tasks={tasks}
          cannotChange={cannotChange}
          isWorking={isWorking}
          onUpdate={onUpdate}
          onFinishTasks={onFinishTasks}
          onShowOnly={onShowOnly}
          onNewTask={onNewTask}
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
            An epic is finished once all its tasks are. Park one to take it off
            the board.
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

function EpicRows({
  epics,
  tasks,
  label,
  onOpen,
}: {
  epics: readonly BoardEpic[];
  tasks: readonly BoardTask[];
  label: string;
  onOpen: (epicId: string) => void;
}) {
  return (
    <PhoneRows
      label={label}
      rows={epics.map((epic) => {
        const progress = epicProgress(epic, tasks);
        return {
          id: epic.id,
          label: epic.title,
          title: <EpicToken epic={epic} size="md" />,
          description: progressText(progress),
          hasChevron: true,
        };
      })}
      onActivate={onOpen}
    />
  );
}

function List({
  epics,
  tasks,
  cannotChange,
  isWorking,
  onCreate,
  onOpen,
}: Pick<
  EpicsSheetProps,
  "epics" | "tasks" | "cannotChange" | "isWorking" | "onCreate"
> & { onOpen: (epicId: string) => void }) {
  const [title, setTitle] = useState("");
  const [showsFinished, setShowsFinished] = useState(false);
  const name = title.trim();
  const active = epicsBy("active", epics);
  const parked = epicsBy("parked", epics);
  const finished = epicsBy("finished", epics);
  const rows = { tasks, onOpen };
  return (
    <>
      {epics.length === 0 && (
        <PanelEmptyState
          icon={Layers}
          title="No epics yet"
          description="Add one below, then pick it on a task."
        />
      )}
      {active.length > 0 && <EpicRows {...rows} label="Epics" epics={active} />}
      {parked.length > 0 && (
        <PhoneSection title="Parked, off the board">
          <EpicRows {...rows} label="Parked" epics={parked} />
        </PhoneSection>
      )}
      {finished.length > 0 && (
        <PhoneSection
          title={`Finished (${finished.length})`}
          end={
            <Button
              variant="ghost"
              size="lg"
              label={showsFinished ? "Hide" : "Show"}
              aria-label={`${showsFinished ? "Hide" : "Show"} finished epics`}
              onClick={() => setShowsFinished(!showsFinished)}
            />
          }
        >
          {showsFinished && (
            <EpicRows {...rows} label="Finished" epics={finished} />
          )}
        </PhoneSection>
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

// How far it is, and what to do about it.
function EpicPageContent({
  epic,
  tasks,
  cannotChange,
  isWorking,
  onUpdate,
  onFinishTasks,
  onShowOnly,
  onNewTask,
  onOpen,
}: Pick<
  EpicsSheetProps,
  | "tasks"
  | "cannotChange"
  | "isWorking"
  | "onUpdate"
  | "onFinishTasks"
  | "onShowOnly"
  | "onNewTask"
> & {
  epic: BoardEpic;
  onOpen: (page: EpicPage) => void;
}) {
  const { now } = useUiHost();
  const state = epicState(epic);
  const progress = epicProgress(epic, tasks);
  const { lastChangeAt } = epic;
  const age =
    lastChangeAt !== undefined &&
    formatRelativeAge(now() / 1000 - lastChangeAt);
  const isParked = state === "parked";
  const canChange = !cannotChange;
  const rows = [
    state === "active" && {
      id: "only",
      label: "Show only this epic",
      icon: Eye,
      run: () => onShowOnly(epic.id),
    },
    canChange &&
      !isParked && {
        id: "new",
        label: "New task",
        icon: Plus,
        run: () => onNewTask(epic.id),
      },
    canChange &&
      onFinishTasks &&
      !isParked &&
      progress.review > 0 && {
        id: "finish",
        label: `Finish ${progress.review} in review…`,
        icon: Check,
        run: () =>
          onFinishTasks(
            epic,
            columnTasks(tasks, "review").filter((t) => t.epicId === epic.id),
          ),
      },
    canChange &&
      state !== "finished" && {
        id: "park",
        label: isParked ? "Resume" : "Park",
        description: isParked
          ? "Back on the board, with its tasks"
          : "Off the board for now, with its unfinished tasks",
        icon: isParked ? CirclePlay : CirclePause,
        run: () => void onUpdate(epic.id, { isArchived: !isParked }),
      },
  ].filter((row) => !!row);
  return (
    <>
      <SheetForm>
        <HStack gap={3} align="center">
          <EpicProgressBar progress={progress} />
          <StackItem size="fill">
            <Text type="supporting" color="secondary">
              {progressText(progress)}
              {age && ` · changed ${age === "now" ? "just now" : `${age} ago`}`}
            </Text>
          </StackItem>
        </HStack>
      </SheetForm>
      {rows.length > 0 && (
        <PhoneRows
          label="Its tasks"
          rows={rows.map(({ run: _, ...row }) => ({
            ...row,
            isDisabled: isWorking,
          }))}
          onActivate={(id) => rows.find((row) => row.id === id)?.run()}
        />
      )}
      {cannotChange ? (
        <PhoneNote>{cannotChange}</PhoneNote>
      ) : (
        <>
          <PhoneDivider />
          <EditEpic
            key={epic.id}
            epic={epic}
            isWorking={isWorking}
            onUpdate={onUpdate}
            onOpen={onOpen}
          />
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
            id: "delete",
            label: "Delete epic",
            icon: Trash2,
            isDestructive: true,
            isDisabled: isWorking,
          },
        ]}
        onActivate={(id) => {
          if (id === "colour") onOpen("epic-colour");
          else onOpen("epic-delete");
        }}
      />
    </>
  );
}
