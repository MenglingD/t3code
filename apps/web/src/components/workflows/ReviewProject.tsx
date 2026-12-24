import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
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
import { useState } from "react";
import { workflowReferenceThreadId } from "@t3tools/client-runtime/workflows";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { threadEnvironment } from "../../state/threads";
import { newThreadId } from "../../lib/utils";
import { linkReview, showReviewPanel } from "./reviewConversation";
import { toastManager } from "../ui/toast";

import { useFileContextMenu } from "../../fileContextMenu";
import {
  readThreadShell,
  useProject,
  useQuietThreadShell,
  waitForThreadShell,
} from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import { launchReview, setReviewDraft, newReviewDraft } from "../chat/dualReviewDesktop";
import { defaultPresetId, useReviewProfiles } from "../chat/dualReviewRoles";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useReviewSender, type ReviewSender } from "./ReviewChange";
import {
  readReviewOrigin,
  useReviewOrigin,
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
  const origin = useReviewOrigin(run.runId, environmentId);
  const bound = run.subject ? workflowReferenceThreadId(run.subject) : null;
  const parent = bound
    ? ThreadId.make(bound)
    : origin && "threadId" in origin.source
      ? origin.source.threadId
      : null;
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
      parent ? { chatThreadId: parent } : undefined,
    );
    if (typeof started !== "string") return started?.rejected ?? "unknown";
    if (origin) rememberReviewOrigin(started, origin);
    if (parent) linkReview(scopeThreadRef(environmentId, parent), started);
    return { started };
  };
  const ended = run.endedAt !== null;
  const send = useReviewSender(environmentId, run.runId, ended ? follow : undefined);
  return {
    project: validProject,
    run,
    parent,
    lead: shell,
    preset: context?.preset ?? defaultPresetId,
    send,
    previous: context?.previous?.runId,
    canContinue: ended && run.status !== "skipped" && !!validProject && !!preset && !!send,
    approvePlan: context?.approvePlan ?? run.version === 10,
    missingPreset: !preset && !!send,
  };
}

export function useOpenReviewChat(info: ReturnType<typeof useReviewProject>) {
  const gt = useGT();
  const navigate = useNavigate();
  const create = useOrchestrationCommand(threadEnvironment.create, { reportFailure: false });
  const [opening, setOpening] = useState(false);
  const open = async () => {
    const { project, run, lead, preset } = info;
    if (!project || opening) return;
    const { environmentId, id: projectId, workspaceRoot } = project;
    const remembered = readReviewOrigin(run.runId, environmentId);
    const known =
      info.parent ??
      (remembered && "threadId" in remembered.source ? remembered.source.threadId : null);
    const ref = scopeThreadRef(environmentId, known ?? newThreadId());
    const error = () => {
      setOpening(false);
      toastManager.add({
        type: "error",
        title: gt`The task cannot be sent yet. Check the project, connection and task text.`,
      });
    };
    setOpening(true);
    if (!known) {
      if (!lead || !info.send) return error();
      const result = await create({
        environmentId,
        input: {
          projectId,
          threadId: ref.threadId,
          title: run.title.replace(/^双审协作 · /, "") || run.title,
          modelSelection: project.defaultModelSelection ?? lead.modelSelection,
          runtimeMode: lead.runtimeMode,
          interactionMode: "default",
          branch: lead.branch,
          worktreePath: null,
        },
      });
      if (result._tag !== "Success") return error();
      rememberReviewOrigin(run.runId, {
        environmentId,
        projectId,
        source: { threadId: ref.threadId },
      });
      linkReview(ref, run.runId);
      setReviewDraft(scopedThreadKey(ref), {
        ...newReviewDraft(workspaceRoot, preset),
        approvePlan: info.approvePlan,
      });
    }
    await waitForThreadShell(ref);
    const shell = readThreadShell(ref);
    if (
      !shell ||
      shell.projectId !== projectId ||
      shell.archivedAt ||
      shell.deletedAt ||
      shell.workflowRun
    )
      return error();
    linkReview(ref, run.runId);
    showReviewPanel(ref, run.runId);
    setOpening(false);
    await navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  };
  return { opening, open };
}

export function ReviewProject({
  info,
  onSelectRun,
}: {
  info: ReturnType<typeof useReviewProject>;
  onSelectRun: (id: string) => void;
}) {
  const gt = useGT();
  const { opening, open } = useOpenReviewChat(info);
  const { project, previous } = info;
  const files = useFileContextMenu(project?.environmentId ?? null);
  if (!project) return null;
  const { environmentId, workspaceRoot } = project;
  const showFolder = () =>
    void files.activate("open", {
      environmentId,
      workspaceRoot: undefined,
      filePath: workspaceRoot,
      isDirectory: true,
    });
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
      {(info.parent || info.send) && (
        <Button size="xs" variant="outline" disabled={opening} onClick={() => void open()}>
          <MessagesSquareIcon />
          {gt`Open project chat`}
        </Button>
      )}
    </div>
  );
}
