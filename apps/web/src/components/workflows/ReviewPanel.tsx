import { ReviewLiveReply } from "./ReviewLiveReply";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  ThreadId,
  EnvironmentId,
  type ScopedThreadRef,
  type WorkflowRunDetail,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ArrowLeftIcon, WorkflowIcon, XIcon, ChevronRightIcon } from "lucide-react";
import { createContext, lazy, Suspense, use, useState } from "react";
import { observeResize } from "../../lib/observeResize";
import { Button } from "../ui/button";
import { showReviewPanel } from "./reviewConversation";
import { usePane } from "./WorkflowPanes";
import type { ReviewConversation } from "./useReviewConversation";
import { reviewDecisions } from "./reviewProgress";
import { DecisionLine } from "./ReviewChange";
import type { WorkflowThreadTarget } from "./WorkflowRunFeed";
import { cn } from "../../lib/utils";

const RunFeed = lazy(() =>
  import("./WorkflowRunFeed").then((module) => ({ default: module.WorkflowRunFeed })),
);
const RoleChat = lazy(() => import("./WorkflowThreadPane"));

export function ReviewPanelToggle({
  thread,
  conversation,
  onCloseOther,
  otherOpen,
}: {
  thread: ScopedThreadRef;
  conversation: ReviewConversation;
  onCloseOther: () => void;
  otherOpen: boolean;
}) {
  const gt = useGT();
  const latest = conversation.active ?? conversation.latest;
  if (!latest) return null;
  const open = !otherOpen && !!conversation.selected;
  return (
    <div className="me-2 shrink-0 [-webkit-app-region:no-drag]">
      <Button
        size="xs"
        variant={open ? "secondary" : "outline"}
        aria-pressed={open}
        onClick={() => {
          if (otherOpen) onCloseOther();
          showReviewPanel(thread, open ? null : latest.run.runId);
        }}
      >
        <WorkflowIcon />
        {gt`Workflow steps`}
        {conversation.active && <span className="size-1.5 rounded-full bg-success" />}
      </Button>
    </div>
  );
}

export function ReviewPanel({
  detail,
  thread,
}: {
  detail: WorkflowRunDetail;
  thread: ScopedThreadRef;
}) {
  const gt = useGT();
  const [role, openRole] = useState<WorkflowThreadTarget | null>(null);
  const [available, setAvailable] = useState(0);
  const measure = (panel: HTMLElement | null) => {
    const row = panel?.parentElement;
    if (!row) return;
    const sync = () => setAvailable(row.clientWidth);
    sync();
    return observeResize(row, sync);
  };
  const wide = available >= 900;
  const panel = usePane({
    label: gt`Resize workflow panel`,
    storageKey: "t3code.workflows.chatPanelWidth",
    edge: "left",
    minWidth: 380,
    defaultWidth: Math.round(available * 0.46),
    maxWidth: Math.max(380, available - 460),
  });
  const { run, steps } = detail;
  const last = reviewDecisions(steps, run.endedAt !== null).at(-1);
  const close = () => showReviewPanel(thread, null);
  const back = () => openRole(null);
  const node = { run, children: [], questions: detail.questions ?? [] };
  return (
    <aside
      ref={measure}
      data-chat-review-panel
      aria-label={gt`Workflow steps`}
      style={wide ? panel.style : undefined}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing)
          return;
        event.stopPropagation();
        if (role) back();
        else close();
      }}
      className={cn(
        "z-30 flex min-h-0 min-w-0 flex-col bg-sidebar text-foreground",
        wide ? "relative w-(--resizable-width) shrink-0" : "absolute inset-0",
      )}
    >
      {wide && panel.handle}
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-3.5">
        {role ? (
          <Button size="xs" variant="ghost" onClick={back}>
            <ArrowLeftIcon />
            {gt`Back to run`}
          </Button>
        ) : (
          <>
            <WorkflowIcon className="size-4 text-primary" />
            <h3 className="truncate text-sm font-semibold">{gt`Workflow steps`}</h3>
          </>
        )}
        <Button
          size="icon-xs"
          className="ms-auto"
          variant="ghost"
          aria-label={gt`Close`}
          onClick={close}
        >
          <XIcon />
        </Button>
      </header>
      <Suspense
        fallback={<p className="p-4 text-xs text-muted-foreground">{gt`Loading the run…`}</p>}
      >
        <div
          className={cn(
            "@container/feed min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both",
            role && "hidden",
          )}
        >
          {last && (
            <div className="mx-4 mt-3 border-b border-border pb-1">
              <DecisionLine item={last} compact />
            </div>
          )}
          <RunFeed
            environmentId={thread.environmentId}
            node={node}
            parent={null}
            shownTab={null}
            inChat
            embedded
            onOpenReference={() => {}}
            onSelect={(id) => showReviewPanel(thread, id)}
            onOpenThread={openRole}
          />
        </div>
        {role && (
          <div className="flex min-h-0 flex-1 flex-col bg-background">
            <RoleChat
              key={role.threadId}
              viaEnvironmentId={thread.environmentId}
              threadRef={scopeThreadRef(
                role.environmentId ? EnvironmentId.make(role.environmentId) : thread.environmentId,
                ThreadId.make(role.threadId),
              )}
            />
          </div>
        )}
      </Suspense>
    </aside>
  );
}

export function ReviewWorkerProgress({
  environmentId,
  worker,
}: {
  environmentId: EnvironmentId;
  worker: { threadId: string; startedAt: string };
}) {
  return (
    <ReviewLiveReply
      thread={scopeThreadRef(environmentId, ThreadId.make(worker.threadId))}
      since={Date.parse(worker.startedAt)}
    />
  );
}

export const CloseOtherPanel = createContext<(() => void) | undefined>(undefined);

export function ReviewMessageLink({
  thread,
  id,
  live,
  stage,
}: {
  thread: ScopedThreadRef;
  id: string;
  live: boolean;
  stage: string;
}) {
  const gt = useGT();
  const closeOther = use(CloseOtherPanel);
  return (
    <button
      type="button"
      onClick={() => {
        closeOther?.();
        showReviewPanel(thread, id);
      }}
      className="mb-1 inline-flex cursor-pointer items-center gap-1 rounded px-1 py-1 text-xs font-medium text-primary hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <WorkflowIcon aria-hidden className="size-3.5" />
      {live ? stage : gt`Dual review`}
      {live && <span className="ms-1 size-1.5 rounded-full bg-success" />}
      <ChevronRightIcon aria-hidden className="size-3.5" />
    </button>
  );
}
