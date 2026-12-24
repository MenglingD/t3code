import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { WorkflowBeat } from "@t3tools/client-runtime/workflows";
import { EnvironmentId, ThreadId, type WorkflowRun, type WorkflowStep } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  CircleAlertIcon,
  LoaderCircleIcon,
  ActivityIcon,
  Rows2Icon,
  Columns2Icon,
  WorkflowIcon,
  BotIcon,
  FilePenLineIcon,
  CompassIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { observeResize } from "../../lib/observeResize";
import { useEnvironmentThread } from "../../state/threads";
import { ReviewProject, useReviewProject } from "./ReviewProject";
import { ReviewChat, type ReviewSender } from "./ReviewChange";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { reviewDecisions, reviewStage } from "./reviewProgress";
import { useReviewLabel } from "./WorkflowRunProgress";
import { useWorkflowThreadOpen } from "./useWorkflowThreadOpen";
import type { WorkflowThreadTarget } from "./WorkflowRunFeed";

function ReviewMark({ name }: { name: string }) {
  const reviewer = /^p\d+-plan-([AB])$/.exec(name)?.[1];
  const worker = /-work$|-sync$/.test(name);
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-7 shrink-0 place-items-center rounded-lg text-sm font-semibold",
        reviewer === "A"
          ? "bg-info/12 text-info-foreground"
          : reviewer === "B"
            ? "bg-guest/12 text-guest-foreground"
            : worker
              ? "bg-success/12 text-success-foreground"
              : "bg-primary/10 text-primary",
      )}
    >
      {reviewer ??
        (worker ? (
          <BotIcon className="size-4" />
        ) : name.endsWith("-document-writer") ? (
          <FilePenLineIcon className="size-4" />
        ) : (
          <CompassIcon className="size-4" />
        ))}
    </span>
  );
}

export function ReviewAgentHeading({
  beat,
  metadata,
  liveWord,
  action,
}: {
  beat: WorkflowBeat;
  metadata: string;
  liveWord: string | null;
  action: ReactNode;
}) {
  const label = useReviewLabel();
  const gt = useGT();
  return (
    <div className="sticky top-0 z-10 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 bg-card py-2">
      <ReviewMark name={beat.name} />
      <h4 className="max-w-full truncate text-sm font-semibold">{label(beat.name)}</h4>
      <SharedTooltipTrigger
        label={metadata}
        render={<span className="min-w-12 flex-1 truncate text-xs text-muted-foreground" />}
      >
        {metadata}
      </SharedTooltipTrigger>
      <span
        className={cn(
          "flex items-center gap-1.5 text-xs",
          beat.status === "failed"
            ? "text-destructive-foreground"
            : beat.status === "running"
              ? "text-success-foreground"
              : "text-muted-foreground",
        )}
      >
        <span aria-hidden className="size-1.5 rounded-full bg-current" />
        {beat.status === "running"
          ? liveWord
          : beat.status === "failed"
            ? gt`failed`
            : gt`Response received`}
      </span>
      {action}
    </div>
  );
}

type OpenThread = (target: WorkflowThreadTarget) => void;

function ReviewStepLink({
  beat,
  active,
  environmentId,
  onOpenThread,
}: {
  beat: WorkflowBeat;
  active: boolean;
  environmentId: EnvironmentId;
  onOpenThread: OpenThread;
}) {
  const label = useReviewLabel();
  const { thread } = beat;
  const open = useWorkflowThreadOpen(
    environmentId,
    thread?.environmentId ? EnvironmentId.make(thread.environmentId) : environmentId,
  );
  return (
    <button
      type="button"
      disabled={!thread || open.open === "unavailable"}
      aria-current={active ? "step" : undefined}
      data-review-step={beat.name}
      className={cn(
        "flex w-full min-w-0 items-center gap-2 rounded-lg px-2.5 py-2 text-start text-xs enabled:cursor-pointer enabled:hover:bg-muted disabled:opacity-65",
        active ? "bg-primary/8 font-medium text-primary" : "text-muted-foreground",
        active && beat.name.endsWith("-plan-B") && "bg-guest/10 text-guest-foreground",
        active && beat.name.endsWith("-plan-A") && "bg-info/10 text-info-foreground",
      )}
      onClick={() => thread && onOpenThread(thread)}
    >
      {beat.status === "failed" ? (
        <CircleAlertIcon className="size-3.5 shrink-0 text-destructive" />
      ) : beat.status === "running" ? (
        <LoaderCircleIcon className="size-3.5 shrink-0 motion-safe:animate-spin" />
      ) : (
        <CheckIcon className="size-3.5 shrink-0 text-success-foreground" />
      )}
      <span className="min-w-0 flex-1 truncate">{label(beat.name)}</span>
      {thread && <ArrowUpRightIcon aria-hidden className="size-3 shrink-0 opacity-60" />}
    </button>
  );
}

// Subscribe only while the current local turn is running. A reused thread may have
// older replies, so exclude anything sent before this step started.
export function CurrentReviewReply({
  beat,
  environmentId,
}: {
  beat: WorkflowBeat;
  environmentId: EnvironmentId;
}) {
  const ref =
    beat.thread && beat.thread.environmentId === null && beat.status === "running"
      ? scopeThreadRef(environmentId, ThreadId.make(beat.thread.threadId))
      : null;
  const state = useEnvironmentThread(ref?.environmentId ?? null, ref?.threadId ?? null);
  const latest = Option.getOrNull(state.data)?.messages.findLast(
    (message) =>
      message.role === "assistant" &&
      DateTime.toEpochMillis(message.createdAt) >= beat.startMs &&
      message.text.trim().length > 0,
  );
  if (!ref || !latest) return null;
  return (
    <p className="mt-1 max-h-40 overflow-y-auto text-sm break-words whitespace-pre-wrap" dir="auto">
      {latest.text.slice(-1500)}
    </p>
  );
}

type ReviewProps = {
  run: WorkflowRun;
  steps: readonly WorkflowStep[];
  beats: readonly WorkflowBeat[];
  asking: boolean;
  environmentId: EnvironmentId;
  onOpenThread: OpenThread;
  card: (beat: WorkflowBeat) => ReactNode;
  children: ReactNode;
};
export function ReviewWorkspace(props: ReviewProps & { onSelectRun: (id: string) => void }) {
  const info = useReviewProject(props.environmentId, props.run, props.steps);
  const gt = useGT();
  return (
    <>
      <ReviewProject info={info} onSelectRun={props.onSelectRun} />
      <ReviewWorkspaceView
        {...props}
        send={info.send}
        canContinue={info.canContinue}
        approvePlan={info.approvePlan}
      />
      {info.missingPreset && (
        <p className="mt-3 text-sm text-warning-foreground">{gt`This preset was removed. Choose another workflow.`}</p>
      )}
    </>
  );
}
export function ReviewWorkspaceView({
  run,
  steps,
  beats,
  asking,
  environmentId,
  onOpenThread,
  card,
  children,
  send,
  onSelectRun,
  canContinue = false,
  approvePlan = false,
}: ReviewProps & {
  send: ReviewSender | null;
  onSelectRun?: (id: string) => void;
  canContinue?: boolean;
  approvePlan?: boolean;
}) {
  const gt = useGT();
  const ended = run.endedAt !== null;
  const agents = beats.filter((beat) => beat.kind === "agent");
  // Parallel starts can be journaled in either order. Keep A above B in both views.
  const timeline = agents.slice();
  for (let i = 1; i < timeline.length; i++) {
    const prior = timeline[i - 1]!,
      next = timeline[i]!;
    if (prior.name.endsWith("-plan-B") && prior.name.slice(0, -1) + "A" === next.name) {
      timeline[i - 1] = next;
      timeline[i] = prior;
    }
  }
  const current = reviewStage(agents);
  const [preference, setLayout] = useState<"stack" | "side" | "A" | "B" | null>(null);
  const [room, setRoom] = useState<"narrow" | "normal" | "wide">("normal");
  const measureStage = (node: HTMLDivElement | null) => {
    if (!node) return;
    const measure = () =>
      setRoom(node.clientWidth >= 880 ? "wide" : node.clientWidth >= 640 ? "normal" : "narrow");
    measure();
    return observeResize(node, measure);
  };
  const layout =
    preference === "side" && room === "narrow"
      ? "stack"
      : (preference ?? (room === "wide" ? "side" : "stack"));
  const dual = current.length === 2;
  const visible =
    dual && (layout === "A" || layout === "B")
      ? current.filter((beat) => beat.name.endsWith("-" + layout))
      : current;
  const switches = [
    ["stack", gt`Stacked reviewers`, <Rows2Icon key="rows" aria-hidden className="size-3.5" />],
    [
      "side",
      gt`Side-by-side reviewers`,
      <Columns2Icon key="columns" aria-hidden className="size-3.5" />,
    ],
    ["A", gt`Focus reviewer A`, "A"],
    ["B", gt`Focus reviewer B`, "B"],
  ] as const;
  const decisions = reviewDecisions(steps, ended);
  const deciding =
    !ended && current.some((beat) => beat.name.endsWith("-triage") && beat.status === "running");
  const ready =
    steps.some((step) => step.name === "open-changes" && step.status === "completed") &&
    !steps.some(
      (step) => step.name.endsWith("-document-writer") || /^r\d+-verdict$/.test(step.name),
    );
  return (
    <div
      className="mt-4 flex min-w-0 flex-col gap-4 @2xl/feed:flex-row @2xl/feed:items-start"
      data-review-workspace
    >
      <nav
        className="min-w-0 rounded-xl border border-border bg-sidebar p-2 @2xl/feed:sticky @2xl/feed:top-3 @2xl/feed:w-44 @2xl/feed:shrink-0"
        aria-label={gt`Workflow steps`}
        aria-description={gt`Select a step to open its own chat. This view keeps following the run.`}
      >
        <h3 className="flex items-center gap-2 px-2.5 pt-1 pb-2.5 text-sm font-semibold @2xl/feed:pt-2">
          <WorkflowIcon aria-hidden className="size-4 text-muted-foreground" />
          {gt`Workflow steps`}
        </h3>
        <div className="flex items-start gap-1.5 overflow-x-auto @2xl/feed:max-h-[55vh] @2xl/feed:flex-col @2xl/feed:items-stretch @2xl/feed:overflow-y-auto">
          {timeline.map((beat, index) => (
            <div key={beat.name} className="min-w-0 shrink-0">
              {/^p\d+-plan-[AB]$/.test(beat.name) &&
                !timeline[index - 1]?.name.startsWith(beat.name.slice(0, -1)) && (
                  <p className="hidden px-2.5 pt-2 pb-2 text-2xs font-medium text-muted-foreground @2xl/feed:block">
                    {gt`Dual review`} · {beat.name.split("-")[0]?.slice(1)}
                  </p>
                )}
              <ReviewStepLink
                beat={beat}
                active={!ended && current.includes(beat)}
                environmentId={environmentId}
                onOpenThread={onOpenThread}
              />
            </div>
          ))}
        </div>
      </nav>
      <div ref={measureStage} className="flex min-w-0 flex-1 flex-col gap-4">
        {!ended && current.length > 0 && (
          <section className="space-y-3" aria-label={gt`Current stage`}>
            <div className="flex items-center gap-2 text-sm font-semibold">
              <ActivityIcon aria-hidden className="size-4 text-success-foreground" />
              {gt`Current stage`}
              {dual && (
                <div className="ms-auto flex items-center gap-0.5 rounded-lg bg-muted/70 p-0.5">
                  {switches.map(([key, title, icon]) => (
                    <SharedTooltipTrigger
                      key={key}
                      label={title}
                      render={
                        <button
                          type="button"
                          aria-label={title}
                          aria-pressed={layout === key}
                          disabled={key === "side" && room === "narrow"}
                          onClick={() => setLayout(key)}
                          className={cn(
                            "grid h-6 w-7 cursor-pointer place-items-center rounded-md text-xs transition-colors hover:text-foreground disabled:cursor-default disabled:opacity-40",
                            layout === key
                              ? "bg-card text-primary shadow-xs"
                              : "text-muted-foreground",
                          )}
                        />
                      }
                    >
                      {icon}
                    </SharedTooltipTrigger>
                  ))}
                </div>
              )}
            </div>
            <div
              data-review-layout={dual ? layout : "single"}
              className={cn(
                "grid min-w-0 items-start gap-3",
                dual && layout === "side" ? "grid-cols-2" : "grid-cols-1",
              )}
            >
              {visible.map((beat) => (
                <div
                  key={beat.name}
                  data-step={beat.name}
                  className={cn(
                    "min-w-0 overflow-y-auto rounded-xl border border-border bg-card px-3.5 pb-2.5 shadow-xs",
                    dual && layout === "stack" ? "max-h-[28vh]" : "max-h-[44vh]",
                  )}
                >
                  {card(beat)}
                </div>
              ))}
            </div>
          </section>
        )}
        {children}
        <ReviewChat
          key={run.runId}
          run={run}
          send={send}
          asking={asking}
          ready={ready}
          canContinue={canContinue}
          approvePlan={approvePlan}
          {...(onSelectRun ? { onSelectRun } : {})}
          decisions={decisions}
          deciding={deciding}
        />
      </div>
    </div>
  );
}
