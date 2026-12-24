import { create } from "zustand";
import * as Schema from "effect/Schema";
import { useLocalStorage, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import { randomUUID } from "~/lib/utils";
import {
  defaultPresetId,
  reviewAssignments,
  reviewTask,
  type ReviewProfile,
} from "./dualReviewRoles";
import { readDesktopBootstrapsResult } from "../../connection/desktopLocal";
import { isLoopbackHostname } from "../../environments/primary/target";

export type ReviewOptions = {
  approvePlan: boolean;
};

export type ReviewDraft = ReviewOptions & {
  key: string;
  preset: string;
  project: string;
  busy: boolean;
};

// The composer can remount when moving between drafts. Keep the mode tied to its original draft.
export const useReviewDrafts = create<ReadonlyMap<string, ReviewDraft>>(() => new Map());

const Mode = Schema.NullOr(
  Schema.Struct({ key: Schema.String, preset: Schema.String, approvePlan: Schema.Boolean }),
);
const modeKey = (owner: string) => "t3code:dual-review:mode:" + owner;
export function useReviewMode(owner: string, project: string | null | undefined) {
  const [saved] = useLocalStorage(modeKey(owner), null, Mode);
  const current = useReviewDrafts((state) => state.get(owner));
  return current ?? (saved && project ? { ...saved, project, busy: false } : null);
}
export function setReviewDraft(owner: string, value: ReviewDraft | null) {
  if (!value?.busy)
    writeLocalStorageValue(
      modeKey(owner),
      value ? { key: value.key, preset: value.preset, approvePlan: value.approvePlan } : null,
      null,
      Mode,
      { keepRejected: true },
    );
  const next = new Map(useReviewDrafts.getState());
  if (value) next.set(owner, value);
  else next.delete(owner);
  useReviewDrafts.setState(next, true);
}

export function newReviewDraft(project: string, preset = defaultPresetId): ReviewDraft {
  return {
    project,
    preset,
    key: randomUUID(),
    approvePlan: false,
    busy: false,
  };
}

export function isReviewDesktop() {
  return (
    window.location.protocol === "t3code:" &&
    window.location.host === "app" &&
    window.desktopBridge != null
  );
}

export async function launchReview(
  draft: ReviewDraft,
  prompt: string,
  profile: ReviewProfile,
  previous?: { runId: string; context: string },
  chat?: { chatThreadId: string; chatContext?: string },
) {
  const task = reviewTask(prompt);
  if (!task?.goal) return null;
  return postReview({
    key: draft.key,
    ...chat,
    preset: draft.preset,
    ...(previous ? { previous } : {}),
    roles: reviewAssignments(profile),
    ui: profile.ui,
    project: draft.project,
    ...task,
    acceptance:
      "按用户明确要求处理。答疑直接回复，简单任务按需验证，复杂任务按方案逐项提供证据，未验证的要求不得记为通过。",
    approvePlan: draft.approvePlan,
    afterFirst: false,
    maxRounds: 1,
  });
}

export function submitReviewChange(runId: string, key: string, text: string) {
  return postReview({ type: "change", target: runId, key, text: text.trim() });
}

async function postReview(body: Record<string, unknown>) {
  if (!isReviewDesktop()) return null;
  const bootstraps = readDesktopBootstrapsResult();
  if (bootstraps._tag !== "Success" || !bootstraps.primary?.httpBaseUrl) return null;
  const base = new URL(bootstraps.primary.httpBaseUrl);
  if (
    base.protocol !== "http:" ||
    !isLoopbackHostname(base.hostname) ||
    !base.port ||
    base.username ||
    base.password
  )
    return null;

  // Only the private desktop build folder contains the dedicated hook. Never forward login headers.
  const signal = AbortSignal.timeout(15000);
  const options = {
    cache: "no-store",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
    signal,
  } as const;
  const config = await fetch("/dual-review.local.json", options);
  if (!config.ok) return null;
  const path: unknown = await config.json();
  if (
    typeof path !== "string" ||
    !/^\/api\/hooks\/wf-dual-review\.desktop\/[a-f0-9-]{36}$/.test(path)
  ) {
    return null;
  }
  const response = await fetch(new URL(path, base.origin), {
    ...options,
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/vnd.t3code.dual-review+json",
    },
    body: JSON.stringify(body),
  });
  if ([400, 403, 404, 413, 429].includes(response.status)) return { rejected: response.status };
  if (response.status !== 202) return null;
  const result: unknown = await response.json();
  return result &&
    typeof result === "object" &&
    "runId" in result &&
    typeof result.runId === "string" &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(result.runId)
    ? result.runId
    : null;
}
