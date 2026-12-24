import { workflowReferenceThreadId } from "@t3tools/client-runtime/workflows";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  detectPastedSecrets,
  pastedSecretReferenceFiles,
} from "@t3tools/client-runtime/secret-request";
import {
  ComposerContextId,
  MessageId,
  type OrchestrationMessageContext,
  type OrchestrationV2ProjectedTurnItem,
  type ScopedThreadRef,
  type WorkflowRunDetail,
  type WorkflowRun,
} from "@t3tools/contracts";
import { formatComposerContextReference } from "@t3tools/shared/composerContextReferences";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { create } from "zustand";
import { useLocalStorage, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import type { ChatMessage } from "../../types";
import { reviewHistory } from "./reviewContext";
import { reviewDecisions, reviewStage } from "./reviewProgress";

const linkKey = (ref: ScopedThreadRef) => "t3code:dual-review:runs:" + scopedThreadKey(ref);
const Runs = Schema.Array(Schema.String);
const empty: readonly string[] = [];
export function linkReview(ref: ScopedThreadRef, runId: string) {
  writeLocalStorageValue(
    linkKey(ref),
    (ids: readonly string[]) => (ids.includes(runId) ? ids : [...ids, runId]),
    empty,
    Runs,
    { keepRejected: true },
  );
}
export function useLinkedReviews(ref: ScopedThreadRef) {
  return useLocalStorage(linkKey(ref), empty, Runs)[0];
}
export function conversationRunIds(
  threadId: string,
  linked: readonly string[],
  runs: readonly WorkflowRun[],
) {
  const found = runs.filter(
    (run) =>
      run.workflow === "dual-review" &&
      run.subject &&
      workflowReferenceThreadId(run.subject) === threadId,
  );
  return Array.from(
    new Set([
      ...found.toSorted((a, b) => a.startedAt.localeCompare(b.startedAt)).map((run) => run.runId),
      ...linked,
    ]),
  );
}

export const useReviewPanels = create<ReadonlyMap<string, string | null>>(() => new Map());
export function showReviewPanel(ref: ScopedThreadRef, id: string | null) {
  const next = new Map(useReviewPanels.getState());
  next.set(scopedThreadKey(ref), id);
  useReviewPanels.setState(next, true);
}

function reviewResult(run: WorkflowRun) {
  const value = run.result;
  return value &&
    typeof value === "object" &&
    "summary" in value &&
    typeof value.summary === "string"
    ? value.summary
    : null;
}

export type ReviewReceipt = {
  runId: string;
  requestId: string;
  text: string;
  at: string;
};

export function chatReviewMessages(
  detail: WorkflowRunDetail,
  status: string,
  receipts: readonly ReviewReceipt[] = [],
): ChatMessage[] {
  const { run, steps } = detail;
  const responses = reviewDecisions(steps, run.endedAt !== null);
  const activeWorker =
    run.endedAt === null
      ? reviewStage(steps).find(
          (s) => s.status === "running" && !s.environmentId && /-(work|sync)$/.test(s.name),
        )
      : undefined;
  const messages: ChatMessage[] = [];
  const add = (
    key: string,
    role: "user" | "assistant",
    text: string,
    at: string,
    progress = false,
    pending = false,
  ) => {
    if (!text.trim()) return;
    messages.push({
      id: MessageId.make("review:" + run.runId + ":" + key),
      role,
      text,
      createdAt: at,
      updatedAt: at,
      streaming: false,
      runId: null,
      review: {
        runId: run.runId,
        progress,
        ...(pending ? { waiting: run.endedAt ? ("closed" as const) : ("queued" as const) } : {}),
        ...(progress && activeWorker?.threadId
          ? { worker: { threadId: activeWorker.threadId, startedAt: activeWorker.startedAt } }
          : {}),
      },
    });
  };
  const received = receipts.filter((receipt) => receipt.runId === run.runId);
  if (!responses.length)
    add(
      "entry-decision",
      "user",
      received.find((receipt) => !receipt.requestId)?.text ?? run.title.replace(/^双审协作 · /, ""),
      run.startedAt,
    );
  for (const [i, d] of responses.entries()) {
    const at =
      i === 0 ? run.startedAt : (steps.find((s) => s.name === d.key)?.startedAt ?? run.updatedAt);
    const receipt = d.requestId ? received.find((entry) => entry.requestId === d.requestId) : null;
    add(d.requestId || d.key, "user", d.text, receipt?.at ?? at);
    if (d.answer && !(run.endedAt && d === responses.at(-1) && d.answer === reviewResult(run)))
      add(d.key + "-reply", "assistant", d.answer, at);
  }
  for (const receipt of received) {
    if (receipt.requestId && !responses.some((d) => d.requestId === receipt.requestId))
      add(receipt.requestId, "user", receipt.text, receipt.at, false, true);
  }
  const result = reviewResult(run);
  if (run.endedAt) {
    add("result", "assistant", result ?? run.detail ?? status, run.endedAt);
    return messages;
  }
  const revision = responses.at(-1)?.revision ?? 1;
  const lead = steps.find((s) => s.name === "p" + revision + "-lead" && s.status === "completed");
  const decision = lead?.result;
  if (
    lead &&
    decision &&
    typeof decision === "object" &&
    "rationale" in decision &&
    typeof decision.rationale === "string"
  ) {
    add(
      lead.name,
      "assistant",
      [
        decision.rationale,
        "plan" in decision && typeof decision.plan === "string" ? decision.plan : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      lead.endedAt ?? lead.startedAt,
    );
  }
  const worker = steps.findLast(
    (s) => s.name === "r" + revision + "-work" && s.status === "completed",
  );
  if (worker && typeof worker.result === "string")
    add(worker.name, "assistant", worker.result, worker.endedAt ?? worker.startedAt);
  add("live", "assistant", status, run.updatedAt, true);
  return messages;
}

export function reviewCanReceive({ run, steps, questions }: WorkflowRunDetail) {
  return (
    run.endedAt === null &&
    run.status !== "paused" &&
    !questions?.length &&
    steps.some((s) => s.name === "open-changes" && s.status === "completed") &&
    !steps.some((s) => s.name.endsWith("-document-writer") || /^r\d+-verdict$/.test(s.name))
  );
}

function shareable(text: string) {
  return !detectPastedSecrets(text) && !pastedSecretReferenceFiles(text).length;
}

// Only completed, user-visible turns from this chat. A fresh context drops all earlier turns.
export function recentChat(rows: readonly OrchestrationV2ProjectedTurnItem[], since?: string) {
  const messages: string[] = [];
  for (const { item } of rows) {
    if (item.type !== "user_message" && item.type !== "assistant_message") continue;
    if (item.type === "user_message" && item.freshContext) messages.length = 0;
    if (since && DateTime.toEpochMillis(item.startedAt ?? item.updatedAt) <= Date.parse(since))
      continue;
    if (item.type === "user_message" && (item.createdBy !== "user" || item.context?.guest))
      continue;
    if (item.type === "assistant_message" && item.streaming) continue;
    if (!item.text.trim() || !shareable(item.text)) continue;
    const content = item.text.trim();
    messages.push(
      (item.type === "user_message" ? "用户" : "助手") +
        "\n" +
        (content.length > 1400 ? content.slice(0, 1399) + "…" : content),
    );
  }
  return messages.slice(-4).join("\n\n");
}

export function reviewTransfer(
  detail: WorkflowRunDetail | null,
  latestUserAt: string | null,
  fresh: boolean,
) {
  if (
    !detail ||
    fresh ||
    detail.run.status !== "completed" ||
    !detail.run.endedAt ||
    (latestUserAt && Date.parse(latestUserAt) >= Date.parse(detail.run.endedAt))
  )
    return null;
  const context = reviewHistory(detail.run, detail.steps);
  return shareable(context) ? { runId: detail.run.runId, context } : null;
}

export type ReviewTransfer = NonNullable<ReturnType<typeof reviewTransfer>>;
export function attachReviewResult(
  input: { text: string; context: OrchestrationMessageContext | undefined },
  prior: ReviewTransfer | null,
  label: string,
) {
  if (!prior || input.text.trimStart().startsWith("/")) return input;
  const record = {
    kind: "workflow-result",
    version: 1 as const,
    contextId: ComposerContextId.make("review_" + prior.runId.slice(0, 100)),
    label,
    payload: {
      reference: prior.context,
      instructions:
        "Earlier conversation for context only. Do not repeat prior actions or reuse prior authorizations.",
    },
  };
  return {
    text: input.text + "\n\n" + formatComposerContextReference(record),
    context: {
      ...input.context,
      version: 1 as const,
      records: [...(input.context?.records ?? []), record],
    },
  };
}
