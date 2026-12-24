import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  detectPastedSecrets,
  pastedSecretReferenceFiles,
} from "@t3tools/client-runtime/secret-request";
import {
  ThreadId,
  type EnvironmentId,
  type WorkflowRun,
  type WorkflowStep,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { FolderOpenIcon, MessagesSquareIcon, HistoryIcon } from "lucide-react";
import { useComposerDraftStore, composerTargetKey } from "../../composerDraftStore";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useFileContextMenu } from "../../fileContextMenu";
import { readThreadShell, useProject, useQuietThreadShell } from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import { launchReview, setReviewDraft, useReviewDrafts } from "../chat/dualReviewDesktop";
import { defaultPresetId, useReviewProfiles } from "../chat/dualReviewRoles";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useReviewSender, type ReviewSender } from "./ReviewChange";
import {
  readReviewOrigin,
  rememberReviewOrigin,
  reviewContext,
  reviewHistory,
} from "./reviewContext";

export function useReviewProject(
  environmentId: EnvironmentId,
  run: WorkflowRun,
  steps: readonly WorkflowStep[],
) {
  const lead = steps.find(
    (s) => s.kind === "agent" && s.name === "entry-triage" && s.environmentId === null,
  );
  const shell = useQuietThreadShell(
    lead?.threadId ? scopeThreadRef(environmentId, ThreadId.make(lead.threadId)) : null,
  );
  const origin = readReviewOrigin(run.runId, environmentId);
  const projectId = shell?.projectId ?? origin?.projectId;
  const project = useProject(projectId ? scopeProjectRef(environmentId, projectId) : null);
  const context = reviewContext(steps);
  const { profiles } = useReviewProfiles();
  const preset = profiles.find((p) => p.id === (context?.preset ?? defaultPresetId));
  const validProject =
    project &&
    !project.isScratch &&
    project.archivedAt == null &&
    (!shell || (shell.worktreePath === null && shell.workflowRun?.runId === run.runId)) &&
    (!origin || origin.projectId === project.id)
      ? project
      : null;
  const follow: ReviewSender = async (key, prompt, approvePlan) => {
    if (!validProject || !preset) return "closed";
    const history = reviewHistory(run, steps);
    if (detectPastedSecrets(history) || pastedSecretReferenceFiles(history).length)
      return "sensitive";
    const started = await launchReview(
      {
        key,
        project: validProject.workspaceRoot,
        preset: preset.id,
        approvePlan: !!approvePlan,
        busy: false,
      },
      prompt,
      preset.profile,
      { runId: run.runId, context: history },
    );
    if (typeof started !== "string") return started?.rejected ?? "unknown";
    if (origin) rememberReviewOrigin(started, origin);
    return { started };
  };
  const ended = run.endedAt !== null;
  const send = useReviewSender(environmentId, run.runId, ended ? follow : undefined);
  return {
    project: validProject,
    origin,
    send,
    previous: context?.previous?.runId,
    canContinue: ended && run.status !== "skipped" && !!validProject && !!preset && !!send,
    approvePlan: context?.approvePlan ?? run.version === 10,
    missingPreset: !preset && !!send,
  };
}

export function ReviewProject({
  info,
  onSelectRun,
}: {
  info: ReturnType<typeof useReviewProject>;
  onSelectRun: (id: string) => void;
}) {
  const gt = useGT();
  const open = useNewThreadHandler();
  const navigate = useNavigate();
  const { project, origin, previous } = info;
  const files = useFileContextMenu(project?.environmentId ?? null);
  if (!project) return null;
  const { environmentId, id, workspaceRoot } = project;
  const showFolder = () =>
    void files.activate("open", {
      environmentId,
      workspaceRoot: undefined,
      filePath: workspaceRoot,
      isDirectory: true,
    });
  const ordinary = async () => {
    const source = origin?.source;
    const drafts = useReviewDrafts.getState();
    if (source && "threadId" in source) {
      const ref = scopeThreadRef(environmentId, source.threadId);
      const thread = readThreadShell(ref);
      if (
        thread?.projectId === id &&
        !thread.workflowRun &&
        !thread.archivedAt &&
        !drafts.has(composerTargetKey(ref))
      ) {
        await navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
        return;
      }
    }
    if (source && "draftId" in source) {
      const draft = useComposerDraftStore.getState().getDraftSession(source.draftId);
      if (
        draft?.environmentId === environmentId &&
        draft.projectId === id &&
        !draft.promotedTo &&
        !drafts.has(composerTargetKey(source.draftId))
      ) {
        await navigate({ to: "/draft/$draftId", params: { draftId: source.draftId } });
        return;
      }
    }
    const result = await open(scopeProjectRef(environmentId, id), {
      envMode: "local",
      worktreePath: null,
    });
    if (result && !useReviewDrafts.getState().get(result.draftId)?.busy)
      setReviewDraft(result.draftId, null);
  };
  const path = workspaceRoot.replace(/^\/(?:Users|home)\/[^/]+(?=\/)/, "~");
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 border-b border-border/70 pb-2 text-xs">
      <SharedTooltipTrigger
        label={workspaceRoot}
        render={
          <button
            type="button"
            onClick={showFolder}
            disabled={!files.capabilities.canOpenDefault}
            className="inline-flex min-w-0 flex-1 basis-40 items-center gap-2 rounded-md py-1 text-start enabled:cursor-pointer enabled:hover:text-primary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      >
        <FolderOpenIcon aria-hidden className="size-4 shrink-0 text-primary" />
        <span className="max-w-[45%] truncate font-semibold">{project.title}</span>
        <span dir="ltr" className="truncate text-muted-foreground">
          {path}
        </span>
      </SharedTooltipTrigger>
      {previous && (
        <Button size="xs" variant="ghost" onClick={() => onSelectRun(previous)}>
          <HistoryIcon />
          {gt`Previous run`}
        </Button>
      )}
      <Button size="xs" variant="outline" onClick={() => void ordinary()}>
        <MessagesSquareIcon />
        {gt`Single model chat`}
      </Button>
    </div>
  );
}
