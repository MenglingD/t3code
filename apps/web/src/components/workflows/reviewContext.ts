import {
  type WorkflowRun,
  type WorkflowStep,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { DraftId } from "../../composerDraftStore";
import {
  getLocalStorageItem,
  writeLocalStorageValue,
  useLocalStorage,
} from "../../hooks/useLocalStorage";
import { reviewDecisions } from "./reviewProgress";

const Origin = Schema.Struct({
  environmentId: EnvironmentId,
  projectId: ProjectId,
  source: Schema.Union([
    Schema.Struct({ draftId: DraftId }),
    Schema.Struct({ threadId: ThreadId }),
  ]),
});
export type ReviewOrigin = typeof Origin.Type;
const sourceKey = (runId: string) => "t3code:dual-review:origin:" + runId;

const StoredOrigin = Schema.NullOr(Origin);
// Only route ids stay on the desktop. Never put drafts, paths or credentials in browser storage.
export function rememberReviewOrigin(runId: string, origin: ReviewOrigin) {
  writeLocalStorageValue(sourceKey(runId), origin, null, StoredOrigin, {
    keepRejected: true,
  });
}

export function useReviewOrigin(runId: string, environmentId: EnvironmentId) {
  const [origin] = useLocalStorage(sourceKey(runId), null, StoredOrigin);
  return origin?.environmentId === environmentId ? origin : null;
}
export function readReviewOrigin(runId: string, environmentId: EnvironmentId) {
  try {
    const origin = getLocalStorageItem(sourceKey(runId), Origin);
    return origin?.environmentId === environmentId ? origin : null;
  } catch {
    return null;
  }
}

const readContext = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      preset: Schema.String,
      approvePlan: Schema.Boolean,
      previous: Schema.NullOr(Schema.Struct({ runId: Schema.String, context: Schema.String })),
    }),
  ),
);

export function reviewContext(steps: readonly WorkflowStep[]) {
  const info = readContext(
    steps.find((step) => step.name === "review-context" && step.status === "completed")?.result,
  );
  return info._tag === "Some" ? info.value : null;
}

function excerpt(text: string, limit: number) {
  return text.length <= limit ? text : text.slice(0, limit - 16) + "\n[…已省略部分内容…]";
}

// Carry only the conversation and result. Never forward the raw webhook, agent instructions or role logs.
export function reviewHistory(run: WorkflowRun, steps: readonly WorkflowStep[]) {
  const prior = reviewContext(steps)?.previous?.context;
  const messages = reviewDecisions(steps, true).map((d) => d.text);
  const result = run.result;
  const summary =
    result &&
    typeof result === "object" &&
    !Array.isArray(result) &&
    "summary" in result &&
    typeof result.summary === "string"
      ? result.summary
      : run.detail;
  const latest = [
    excerpt(messages[0] ?? run.title, 1200),
    ...messages
      .slice(1)
      .slice(-5)
      .map((text) => excerpt(text, 300)),
  ].join("\n");
  return [prior, "用户消息\n" + latest, summary && "上轮结果\n" + excerpt(summary, 8000)]
    .filter(Boolean)
    .join("\n\n");
}
