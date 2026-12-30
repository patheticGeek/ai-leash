// One thread: its transcript with the composer over its end, in the centre
// or (`isCompact`) in the side panel.

import type { DemoThreadState } from "@ai-leash/core/demo";
import { insertQuote, threadMentionText } from "@ai-leash/core/text";
import { isTurnRunning } from "@ai-leash/core/transcript";
import { fixedWorktree, type SubAgentJob } from "@ai-leash/core/workspace";
import {
  CheckoutBar,
  ComposerView,
  NewThreadHero,
  PERMISSION_LEVEL_OPTIONS,
  StartsWithRow,
} from "@ai-leash/ui/composer";
import { ReviewDrawer } from "@ai-leash/ui/panels";
import { UiPickedContext, UiSendContext } from "@ai-leash/ui/primitives";
import {
  ElicitationPrompt,
  PermissionPrompt,
  QuoteSelection,
  SideThreadEmpty,
  SideThreadLine,
  ThreadBanners,
  ThreadPanel,
  type ThreadSurface,
  ThreadTranscript,
  useComposerInset,
} from "@ai-leash/ui/thread";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { answerPermission, answerQuestion, NOTHING_SENT } from "./answers";
import { DragGhost } from "./DragGhost";
import {
  ACTIONS,
  branchesFor,
  checkoutOf,
  MODELS,
  mentionLookup,
  PROJECT,
  ResolveThread,
  ROOT,
  WORKTREES,
} from "./project";
import { Running } from "./Running";
import { reviewOf } from "./review";
import {
  armsAutoResume,
  opensSideThread,
  picksChoice,
  picksModel,
  sendsReview,
  turnStartedAt,
} from "./sceneData";
import { selectText } from "./selectText";
import type { Demo } from "./useDemo";

// The agent of a thread that names none, and what the scenarios call it.
const NATIVE_AGENT = "Native agent";
const NO_REPOSITORY = "This demo has no repository behind it.";

// What a git picker does with a pick: it shows the reason it can't.
const noRepository = () => Promise.reject(NO_REPOSITORY);
const nothing = () => {};

const STARTS_WITH = {
  agentsMd: ["AGENTS.md"],
  hasProjectMemory: true,
  skillCount: 1,
  actionCount: ACTIONS.length,
};

export function ThreadView({
  demo,
  thread,
  subAgents,
  isCompact = false,
  sideOf = null,
}: {
  demo: Demo;
  thread: DemoThreadState;
  subAgents: SubAgentJob[];
  isCompact?: boolean;
  // A side thread's main thread, by name.
  sideOf?: string | null;
}) {
  const { scene, shown, visitor, change, say, skipTo, openThread } = demo;
  const { id, agent = NATIVE_AGENT } = thread.meta;
  const { entries, plans, info } = thread.state;
  const { usage, rateLimit } = info;
  const running = isTurnRunning(thread.state);
  const isAcp = agent !== NATIVE_AGENT;
  const checkout = checkoutOf(id);
  const isNewThread =
    !isCompact && entries.length === 0 && id === scene.thread.id;

  const { transcriptRef, onComposerHeight } = useComposerInset(isCompact);
  const startedAt = turnStartedAt(thread);
  // The visitor's pick, else the script's; the same for the picker being open.
  const [pickedModel, setPickedModel] = useState<string | null>(null);
  const [isPickerOpen, setPickerOpen] = useState<boolean | null>(null);
  const model = pickedModel ?? thread.meta.model ?? null;
  const picker = shown.modelPicker?.thread === id ? shown.modelPicker : null;
  const isModelsOpen = isPickerOpen ?? picker !== null;
  // The popover also reports the script opening it, which isn't the visitor's.
  const onModelsOpenChange = (isOpen: boolean) => {
    if (isOpen !== isModelsOpen) setPickerOpen(isOpen);
  };
  const pickModel = (key: string) => {
    const picks = picksModel(id, key);
    // One the script goes on to pick too: go there.
    const isNext = scene.steps.some(
      (step) => step.at > demo.position && picks(step, scene),
    );
    setPickedModel(isNext ? null : key);
    if (isNext) skipTo((step) => picks(step, scene), NOTHING_SENT);
  };
  const [permission, setPermission] = useState("auto-review");

  // The script's selection, while it leads.
  const selected =
    shown.selection?.thread === id && !demo.isHeld ? shown.selection.text : "";
  useEffect(() => {
    const root = transcriptRef.current;
    if (root && selected) return selectText(root, selected);
  }, [selected, transcriptRef]);

  const dockRef = useRef<HTMLDivElement>(null);
  // The model picker gives the focus back to its button, whose tooltip then
  // stays up. The script goes on to type, so it leaves the button.
  const isScriptTyping = thread.composer !== "" && !demo.isHeld;
  useEffect(() => {
    const focused = document.activeElement;
    if (
      isScriptTyping &&
      focused instanceof HTMLButtonElement &&
      dockRef.current?.contains(focused)
    ) {
      focused.blur();
    }
  }, [isScriptTyping]);
  const drag = shown.drag?.thread === id ? shown.drag : null;
  const picked = shown.picked?.thread === id ? shown.picked.message : null;
  // As in the app, the choices wait for the turn to end.
  const onChoice = running
    ? null
    : (message: string) => {
        const isScripted = scene.steps.some(
          (step) =>
            step.kind === "user" &&
            step.action.type === "pick_choice" &&
            step.action.message === message,
        );
        if (!isScripted) {
          say("The app would send that one. This demo goes on with the other.");
        }
        skipTo(picksChoice, NOTHING_SENT);
      };

  const resolveMention = mentionLookup(shown.tabs);
  const text = visitor.drafts[id] ?? thread.composer;
  const setDraft = (draft: string) =>
    change({ drafts: { ...visitor.drafts, [id]: draft } });

  const surface: ThreadSurface = {
    ResolveThread,
    onOpenThread: openThread,
    subAgents: subAgents.map(({ subThreadId, description, status }) => ({
      id: subThreadId,
      description,
      status,
    })),
    onOpenSubAgent: (subAgentId) =>
      change({ subAgentId, sideTab: `sub-agent:${subAgentId}` }),
    checkoutPath: checkout.path,
    currentPlanText: null,
  };

  const review = reviewOf(demo, thread);
  const { comments } = review;

  let prompt: ReactNode;
  if (shown.permission?.threadId === id) {
    prompt = (
      <PermissionPrompt
        requests={[shown.permission]}
        onRespond={(isApproved) => answerPermission(demo, isApproved)}
      />
    );
  } else if (shown.elicitation?.threadId === id) {
    prompt = (
      <ElicitationPrompt
        requests={[shown.elicitation]}
        onRespond={(answer) => answerQuestion(demo, answer)}
      />
    );
  }

  return (
    <ThreadPanel
      isNewThread={isNewThread}
      isCompact={isCompact}
      transcriptRef={transcriptRef}
      hero={
        <NewThreadHero
          projectRoot={ROOT}
          recentProjects={[{ path: ROOT, name: PROJECT }]}
          onSelectProject={nothing}
          onAddProject={() => say("The app adds a folder on your computer.")}
        />
      }
      footer={
        <StartsWithRow
          context={STARTS_WITH}
          acpAgentLabel={isAcp ? agent : null}
        />
      }
      transcript={
        <>
          <UiSendContext value={onChoice}>
            <UiPickedContext value={picked}>
              <ThreadTranscript
                cacheKey={`${scene.id}:${id}`}
                entries={entries}
                sending={running}
                replyStartedAt={startedAt}
                allowRetry={false}
                isCompact={isCompact}
                leading={sideOf && <SideThreadLine mainName={sideOf} />}
                emptyState={sideOf && <SideThreadEmpty mainName={sideOf} />}
                surface={surface}
                isLastWorkOpen={demo.isHeld ? undefined : thread.isWorkOpen}
                isLastHandoffOpen={
                  demo.isHeld ? undefined : thread.isHandoffOpen
                }
              />
            </UiPickedContext>
          </UiSendContext>
          {drag && <DragGhost demo={demo} drag={drag} dock={dockRef} />}
          <QuoteSelection
            root={transcriptRef}
            onQuote={(quoted) =>
              setDraft(
                insertQuote(text, text.length, text.length, quoted).value,
              )
            }
            onSideThread={
              sideOf
                ? undefined
                : () =>
                    skipTo(
                      opensSideThread,
                      "The Side thread scene shows what this opens.",
                    )
            }
          />
        </>
      }
      composer={
        <ComposerView
          value={text}
          onChange={setDraft}
          onSend={() => say(NOTHING_SENT)}
          onStop={() => say(NOTHING_SENT)}
          isRunning={running}
          isFloating={!isNewThread}
          isCompact={isCompact}
          onHeightChange={onComposerHeight}
          dockRef={dockRef}
          drop={
            drag?.isOver ? { token: threadMentionText(drag.mention) } : null
          }
          resolveMention={resolveMention}
          review={
            comments.length > 0
              ? {
                  count: comments.length,
                  onSend: () => skipTo(sendsReview, NOTHING_SENT),
                  drawer: (
                    <ReviewDrawer
                      comments={comments}
                      onOpen={() => change({ sideTab: "diff" })}
                      onDelete={(c) => review.onDelete(c.id)}
                    />
                  ),
                }
              : null
          }
          todo={plans.todo}
          usage={
            usage && {
              usedTokens: usage.promptTokens + usage.completionTokens,
              contextLength: usage.contextLength ?? null,
            }
          }
          attachments={{
            items: [],
            onAttach: () => say("The app attaches files from your computer."),
            onRemove: nothing,
          }}
          toolbar={{
            model: {
              options: MODELS,
              activeKey: model,
              label: model ?? "Model",
              onSelect: pickModel,
              isOpen: isModelsOpen,
              onOpenChange: onModelsOpenChange,
              // The script types until the visitor does.
              query: demo.isHeld ? undefined : picker?.query,
            },
            permission: {
              options: PERMISSION_LEVEL_OPTIONS,
              value: permission,
              onSelect: setPermission,
              isWarning: permission === "full-access",
            },
          }}
          prompt={prompt}
          banners={
            <ThreadBanners
              rateLimit={visitor.isRateLimitHidden ? null : (rateLimit ?? null)}
              onArmAutoResume={() => skipTo(armsAutoResume, NOTHING_SENT)}
              onAlreadyReset={() =>
                say("The app resumes this turn right away.")
              }
              onDismissRateLimit={() => change({ isRateLimitHidden: true })}
              helpOpen={false}
              commands={[]}
              onCloseHelp={nothing}
              running={
                <Running demo={demo} threadId={id} subAgents={subAgents} />
              }
            />
          }
          checkout={
            !isCompact && (
              <CheckoutBar
                worktree={{
                  worktrees: WORKTREES,
                  activePath: checkout.path,
                  projectRoot: ROOT,
                  branches: branchesFor(checkout.branch),
                  fixed: isNewThread ? null : fixedWorktree({}, running),
                  isStarted: !isNewThread,
                  onOpen: nothing,
                  onSelect: () => say(NO_REPOSITORY),
                  onCreate: noRepository,
                  onDelete: noRepository,
                  onQuickCreate: noRepository,
                  suggestBranchName: () => "quiet-harbour",
                }}
                branch={{
                  branch: checkout.branch,
                  branches: branchesFor(checkout.branch),
                  onOpen: nothing,
                  onSelect: noRepository,
                  onCreate: noRepository,
                  onDelete: noRepository,
                }}
              />
            )
          }
        />
      }
    />
  );
}
