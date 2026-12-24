import { useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { workflowReferenceThreadId } from "@t3tools/client-runtime/workflows";
import { EnvironmentId, type ScopedThreadRef, type WorkflowRunDetail } from "@t3tools/contracts";
import { Atom, AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentQuery } from "../../state/query";
import { useReviewMode } from "../chat/dualReviewDesktop";
import { useReviewLabel } from "./WorkflowRunProgress";
import { reviewStage } from "./reviewProgress";
import {
  chatReviewMessages,
  type ReviewReceipt,
  conversationRunIds,
  useLinkedReviews,
  useReviewPanels,
} from "./reviewConversation";

const detailsAtom = Atom.family((key: string) => {
  const [host, ids] = JSON.parse(key) as [string, string[]];
  const environmentId = EnvironmentId.make(host);
  const requests = ids.map((runId) =>
    serverEnvironment.workflowRun({ environmentId, input: { runId } }),
  );
  return Atom.make((get) => {
    const data: WorkflowRunDetail[] = [];
    let loading = false;
    for (const request of requests) {
      const result = get(request);
      const value = AsyncResult.getOrElse(result, () => null);
      if (!value && result._tag !== "Failure") loading = true;
      if (value?.run.workflow === "dual-review") data.push(value);
    }
    return { data, loading };
  });
});
const none = Atom.make({ data: [] as WorkflowRunDetail[], loading: false });
export function useReviewConversation(
  ref: ScopedThreadRef,
  project: string | null,
  enabled: boolean,
  owner: string,
) {
  const gt = useGT();
  const label = useReviewLabel();
  const mode = useReviewMode(owner, project);
  // Receipts cover the gap until the server journals the lead's decision. Keep text in memory only.
  const [receipts, setReceipts] = useState<readonly ReviewReceipt[]>([]);
  const received = (runId: string, requestId: string, text: string) => {
    const at = new Date().toISOString();
    setReceipts((items) => [
      ...items.filter((item) => item.runId === runId && item.requestId !== requestId),
      { runId, requestId, text, at },
    ]);
  };
  const linked = useLinkedReviews(ref);
  const live = useEnvironmentQuery(
    enabled
      ? serverEnvironment.workflowsLive({ environmentId: ref.environmentId, input: {} })
      : null,
  );
  const ids = enabled ? conversationRunIds(ref.threadId, linked, live.data?.runs ?? []) : [];
  const fetched = useAtomValue(
    ids.length ? detailsAtom(JSON.stringify([ref.environmentId, ids])) : none,
  );
  const runs = fetched.data
    .filter(({ run }) => !run.subject || workflowReferenceThreadId(run.subject) === ref.threadId)
    .map((detail) =>
      detail.questions !== undefined
        ? detail
        : {
            ...detail,
            questions: live.data?.questions.filter((q) => q.runId === detail.run.runId) ?? [],
          },
    )
    .sort((a, b) => a.run.startedAt.localeCompare(b.run.startedAt));
  const latest = runs.at(-1) ?? null;
  const active = runs.findLast((d) => d.run.endedAt === null) ?? null;
  const selected = useReviewPanels((map) => map.get(scopedThreadKey(ref)));
  const current =
    selected === null
      ? null
      : (runs.find((d) => d.run.runId === selected) ?? (mode ? (active ?? latest) : null));
  const messages = runs.flatMap((detail) => {
    const stage = reviewStage(detail.steps);
    const status = detail.run.endedAt
      ? gt`Stopped`
      : detail.run.status === "paused"
        ? gt`Paused`
        : detail.questions?.length
          ? gt`Needs you`
          : stage.length === 2
            ? gt`Reviewers A and B are working`
            : stage[0]
              ? label(stage[0].name)
              : gt`Starting workflow…`;
    return chatReviewMessages(detail, status, receipts);
  });
  return {
    latest,
    received,
    active,
    selected: current,
    messages,
    loading: fetched.loading,
  };
}
export type ReviewConversation = ReturnType<typeof useReviewConversation>;
