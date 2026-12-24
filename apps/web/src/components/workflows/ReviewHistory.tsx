import {
  scopeProjectRef,
  scopedProjectKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { useLinkedReviews } from "./reviewConversation";
import type { EnvironmentId, ThreadId, WorkflowRun } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { WorkflowIcon, HistoryIcon } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useOpenReviewChat, useReviewProject } from "./ReviewProject";
import { useReviewOrigin } from "./reviewContext";

type Scope = { environmentId: EnvironmentId; scope: ReadonlySet<string> | null };
export function ReviewHistory({ environmentId, scope }: Scope) {
  const gt = useGT();
  const live = useEnvironmentQuery(serverEnvironment.workflowsLive({ environmentId, input: {} }));
  const legacy =
    live.data?.runs.filter(
      (r) =>
        r.workflow === "dual-review" &&
        r.version >= 10 &&
        r.version < 12 &&
        !r.subject &&
        r.status !== "skipped",
    ) ?? [];
  return (
    <div className="peer/reviews mb-1 px-1">
      <Link
        to="/workflows"
        search={{ env: environmentId }}
        className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-start text-xs font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
      >
        <HistoryIcon className="size-3.5" />
        {gt`Workflow history`}
      </Link>
      {legacy.slice(0, 12).map((run) => (
        <LegacyReview key={run.runId} run={run} environmentId={environmentId} scope={scope} />
      ))}
    </div>
  );
}

function LegacyReview(props: Scope & { run: WorkflowRun }) {
  const origin = useReviewOrigin(props.run.runId, props.environmentId);
  if (origin && "threadId" in origin.source)
    return <KnownOrigin {...props} threadId={origin.source.threadId} />;
  return <LegacyReviewLink {...props} />;
}

function KnownOrigin({ threadId, ...props }: Scope & { run: WorkflowRun; threadId: ThreadId }) {
  const linked = useLinkedReviews(scopeThreadRef(props.environmentId, threadId));
  if (linked.includes(props.run.runId)) return null;
  return <LegacyReviewLink {...props} />;
}

function LegacyReviewLink({ run, environmentId, scope }: Scope & { run: WorkflowRun }) {
  const detail = useEnvironmentQuery(
    serverEnvironment.workflowRun({ environmentId, input: { runId: run.runId } }),
  );
  const info = useReviewProject(environmentId, detail.data?.run ?? run, detail.data?.steps ?? []);
  const { open, opening } = useOpenReviewChat(info);
  const { project } = info;
  if (
    !project ||
    !info.send ||
    (scope && !scope.has(scopedProjectKey(scopeProjectRef(environmentId, project.id))))
  )
    return null;
  return (
    <button
      type="button"
      data-legacy-review
      disabled={opening}
      onClick={() => void open()}
      className="flex w-full min-w-0 cursor-pointer items-start gap-2 rounded-lg px-2 py-2 text-start text-sm hover:bg-sidebar-row-hover disabled:opacity-70"
    >
      <WorkflowIcon className="mt-0.5 size-4 shrink-0 text-primary" />
      <span className="min-w-0">
        <span className="block truncate text-xs font-medium text-sidebar-muted-foreground">
          {project.title}
        </span>
        <span className="line-clamp-2 break-words">{run.title.replace(/^双审协作 · /, "")}</span>
      </span>
    </button>
  );
}
