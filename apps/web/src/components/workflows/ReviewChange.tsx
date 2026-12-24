import {
  ArrowUpIcon,
  ChevronDownIcon,
  ArrowRightIcon,
  CheckIcon,
  LoaderCircleIcon,
  MessagesSquareIcon,
} from "lucide-react";
import { type ReviewDecision } from "./reviewProgress";
import { useRef, useState } from "react";
import { useGT } from "gt-react";
import {
  AuthOrchestrationOperateScope,
  AuthTerminalOperateScope,
  type EnvironmentId,
  type WorkflowRun,
} from "@t3tools/contracts";
import {
  detectPastedSecrets,
  pastedSecretReferenceFiles,
} from "@t3tools/client-runtime/secret-request";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import { randomUUID } from "~/lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { isReviewDesktop, submitReviewChange } from "../chat/dualReviewDesktop";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Textarea } from "../ui/textarea";

// A 202 confirms delivery to T3. Only the receipt step can confirm that the target was still open.
async function readReceipt(environmentId: EnvironmentId, id: string) {
  const signal = AbortSignal.timeout(12_000);
  for (let attempt = 0; attempt < 6; attempt++) {
    const result = await executeAtomQuery(
      appAtomRegistry,
      serverEnvironment.workflowRun({ environmentId, input: { runId: id } }),
      { refresh: true, signal, reportFailure: false },
    );
    if (result._tag === "Success") {
      const receipt = result.value.steps.find(
        (s) => s.name === "queue-change" && s.status === "completed",
      );
      if (receipt) return receipt.result === true ? "queued" : "closed";
      if (result.value.run.endedAt !== null) return "unknown";
    }
    if (signal.aborted) break;
    await new Promise<void>((resolve) => window.setTimeout(resolve, 150 * (attempt + 1)));
  }
  return "unknown";
}

export async function sendUpdate(
  environmentId: EnvironmentId,
  runId: string,
  key: string,
  value: string,
) {
  const id = await submitReviewChange(runId, key, value);
  return typeof id === "string" ? readReceipt(environmentId, id) : (id?.rejected ?? "unknown");
}

type ReviewChangeProps = {
  run: WorkflowRun;
  asking: boolean;
  ready: boolean;
  decisions?: readonly ReviewDecision[];
  deciding?: boolean;
  onSelectRun?: (id: string) => void;
  canContinue?: boolean;
  approvePlan?: boolean;
};

type Receipt = "queued" | "closed" | "unknown" | "sensitive" | number | { started: string };
export type ReviewSender = (key: string, text: string, approvePlan?: boolean) => Promise<Receipt>;
export function useReviewSender(
  environmentId: EnvironmentId,
  runId: string,
  continuation?: ReviewSender,
): ReviewSender | null {
  const primary = usePrimaryEnvironmentId();
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canRun = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  if (!isReviewDesktop() || environmentId !== primary || !canOperate || !canRun) return null;
  return async (key, value, approvePlan) => {
    if (
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      !readEnvironmentScope(environmentId, AuthTerminalOperateScope)
    )
      return "unknown";
    return continuation
      ? continuation(key, value, approvePlan)
      : sendUpdate(environmentId, runId, key, value);
  };
}

export function ReviewChange({
  environmentId,
  ...props
}: ReviewChangeProps & { environmentId: EnvironmentId }) {
  const send = useReviewSender(environmentId, props.run.runId);
  return <ReviewChat {...props} send={send} />;
}

export function ReviewChat({
  run,
  asking,
  decisions = [],
  deciding = false,
  canContinue = false,
  onSelectRun,
  approvePlan = false,
  ready,
  send,
}: ReviewChangeProps & { send: ReviewSender | null }) {
  const gt = useGT();
  const modern = run.version >= 10;
  const [queued, setQueued] = useState<readonly { key: string; text: string }[]>([]);
  const waiting = queued.filter((message) => !decisions.some((d) => d.requestId === message.key));
  const [text, setText] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<{ text: string; key: string } | null>(null);
  const pending = useRef(false);
  const [choice, setConfirm] = useState<boolean | null>(null);
  const confirm = choice ?? approvePlan;
  const form = useRef<HTMLElement | null>(null);
  const continuing = run.endedAt !== null && canContinue;
  const active = (continuing || (ready && run.endedAt === null)) && !asking;
  const submit = async () => {
    const value = text.trim();
    if (!active || !value || pending.current || !send) return;
    if (
      value.length > 6000 ||
      detectPastedSecrets(value) ||
      pastedSecretReferenceFiles(value).length
    ) {
      setNotice(gt`Use up to 6,000 characters and remove keys and secret references.`);
      return;
    }
    if (request.current?.text !== value) request.current = { text: value, key: randomUUID() };
    pending.current = true;
    setBusy(true);
    setNotice(null);
    const message = request.current;
    const status = await (
      continuing ? send(message.key, value, confirm) : send(message.key, value)
    ).catch(() => "unknown" as const);
    pending.current = false;
    setBusy(false);
    if (typeof status === "object") {
      request.current = null;
      setText("");
      if (form.current?.isConnected) onSelectRun?.(status.started);
    } else if (status === "sensitive") {
      setNotice(
        gt`The previous result may contain a secret. Start a new chat without that context.`,
      );
    } else if (status === "queued") {
      request.current = null;
      setText("");
      if (modern) setQueued((list) => [...list, message]);
      else setNotice(gt`Update queued for the next step.`);
    } else if (status === "closed") {
      setNotice(gt`This task is no longer accepting changes. Your text is still here.`);
    } else if (typeof status === "number") {
      setNotice(
        gt`The local workflow rejected this request (HTTP ${status}). Your text is still here.`,
      );
    } else setNotice(gt`Update unconfirmed. Retry the same text to avoid a duplicate.`);
  };
  const writable = send !== null;
  const ended = run.endedAt !== null;
  const latest = decisions.at(-1);
  if (!modern && (!writable || (!active && !text && !notice))) return null;
  return (
    <section
      className="min-w-0 overflow-hidden rounded-xl border border-border bg-card text-sm shadow-xs"
      aria-label={gt`Workflow chat`}
      ref={form}
      data-review-change
    >
      <div className="flex items-center gap-2 border-b border-border/60 bg-muted/30 px-3.5 py-2.5 text-sm font-semibold">
        <MessagesSquareIcon className="size-4 text-primary" aria-hidden />
        {gt`Workflow chat`}
        {deciding && (
          <span
            className="ms-auto inline-flex items-center gap-1.5 text-info-foreground"
            role="status"
          >
            <LoaderCircleIcon className="size-3.5 motion-safe:animate-spin" />
            {gt`Lead reviewer is deciding`}
          </span>
        )}
      </div>
      {decisions.length > 1 && (
        <details className="border-b border-border/60 px-3 py-2 text-xs">
          <summary className="cursor-pointer text-muted-foreground">
            {gt`Earlier messages`} · {decisions.length - 1}
          </summary>
          <div className="max-h-64 divide-y divide-border overflow-auto">
            {decisions.slice(0, -1).map((item) => (
              <DecisionLine key={item.key} item={item} />
            ))}
          </div>
        </details>
      )}
      {latest && (
        <div className="px-3" aria-live="polite">
          <DecisionLine item={latest} key={latest.key} />
        </div>
      )}
      {waiting.map((item) => (
        <div className="mx-3 my-2 text-xs" key={item.key}>
          <p className="max-h-20 overflow-y-auto break-words whitespace-pre-wrap">{item.text}</p>
          <p role="status" className="mt-1 inline-flex items-center gap-1.5 text-muted-foreground">
            {!ended && <LoaderCircleIcon aria-hidden className="size-3 motion-safe:animate-spin" />}
            {ended ? gt`No decision recorded` : gt`Update queued for the next step.`}
          </p>
        </div>
      ))}
      {writable && (continuing || !ended || !!text || busy) && (
        <div className="m-2.5 space-y-1.5 rounded-lg border border-foreground/40 bg-background px-2 py-2 focus-within:border-ring focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring/20 dark:bg-(--surface-raised)">
          <Textarea
            size="sm"
            unstyled
            className="flex w-full [&_textarea]:max-h-32 [&_textarea]:resize-none"
            rows={2}
            aria-label={gt`Update requirements`}
            value={text}
            readOnly={busy}
            onChange={(event) => {
              setText(event.currentTarget.value);
              setNotice(null);
            }}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing &&
                event.keyCode !== 229
              ) {
                event.preventDefault();
                void submit();
              }
            }}
            placeholder={
              continuing
                ? gt`Ask a follow-up about this result…`
                : modern
                  ? gt`Ask about progress or change the task…`
                  : gt`Describe what should change or replace an earlier requirement…`
            }
          />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="me-auto min-w-32 flex-1 ps-2 text-xs text-muted-foreground">
              {asking
                ? gt`Use Adjust in the open question to revise the plan.`
                : continuing
                  ? gt`The lead will use the previous result in a new run.`
                  : ended
                    ? gt`This task is no longer accepting changes. Your text is still here.`
                    : modern
                      ? gt`The lead reviews each message after the current step.`
                      : null}
            </span>
            {continuing && (
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                <Checkbox checked={confirm} disabled={busy} onCheckedChange={setConfirm} />
                {gt`Approve plan first`}
              </label>
            )}
            <Button
              size="sm"
              type="button"
              disabled={!active || busy || !text.trim()}
              onClick={() => void submit()}
            >
              {busy
                ? gt`Submitting…`
                : continuing
                  ? gt`Continue conversation`
                  : modern
                    ? gt`Send to workflow`
                    : gt`Submit update`}
              <ArrowUpIcon aria-hidden className="size-3.5" />
            </Button>
          </div>
        </div>
      )}
      {notice && (
        <p className="px-3 pb-2 text-xs text-muted-foreground" role="status">
          {notice}
        </p>
      )}
    </section>
  );
}

export function DecisionLine({
  item,
  compact = false,
}: {
  item: ReviewDecision;
  compact?: boolean;
}) {
  const gt = useGT();
  const pending = ["partial", "pending", "sent"].includes(item.state);
  const delivered = item.state === "replied" || item.state === "answered";
  const states = {
    pending: gt`Waiting for handoff`,
    partial: gt`One reviewer received it`,
    sent: gt`Sent · awaiting response`,
    replied: gt`Response received`,
    failed: gt`failed`,
    superseded: gt`Replaced by new requirements`,
    closed: gt`No handoff recorded`,
    stopped: gt`Stopped`,
    answered: gt`Direct reply`,
  };
  const target =
    item.route === "ANSWER"
      ? gt`Direct reply`
      : item.route === "WORKER"
        ? gt`Worker`
        : item.route === "STOP"
          ? gt`Stopped`
          : gt`Reviewer A` + " + " + gt`Reviewer B`;
  return (
    <div
      className="space-y-1.5 px-0.5 pt-2.5 pb-1.5 text-xs"
      data-route={item.route}
      data-receipt={item.state}
    >
      {!compact && (
        <p className="max-h-24 overflow-y-auto text-sm break-words whitespace-pre-wrap">
          {item.text}
        </p>
      )}
      <details className="group/reason">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-1.5 rounded-md py-1 font-medium hover:bg-muted/60">
          <span className="text-muted-foreground">{gt`You`}</span>
          <ArrowRightIcon aria-hidden className="size-3.5 text-muted-foreground" />
          <span className="rounded-md bg-primary/8 px-2 py-1 text-primary">{gt`Lead reviewer`}</span>
          <ArrowRightIcon
            aria-hidden
            className={
              pending
                ? "size-3.5 text-info-foreground motion-safe:animate-pulse"
                : "size-3.5 text-muted-foreground"
            }
          />
          <span
            className={
              item.route === "WORKER" || item.route === "ANSWER"
                ? "text-success-foreground"
                : "text-foreground"
            }
          >
            {target}
          </span>
          <span
            role="status"
            className={
              delivered
                ? "ms-auto inline-flex items-center gap-1 text-success-foreground"
                : "ms-auto inline-flex items-center gap-1 text-muted-foreground"
            }
          >
            {pending ? (
              <LoaderCircleIcon aria-hidden className="size-3 motion-safe:animate-spin" />
            ) : delivered ? (
              <CheckIcon aria-hidden className="size-3.5" />
            ) : null}
            {item.state === "answered" || item.state === "stopped" ? null : states[item.state]}
            <ChevronDownIcon
              aria-hidden
              className="size-3.5 text-muted-foreground group-open/reason:rotate-180"
            />
          </span>
        </summary>
        <p className="pt-1 leading-relaxed break-words text-muted-foreground">{item.reason}</p>
      </details>
      {!compact && item.answer && (
        <p className="max-h-48 overflow-y-auto rounded-lg bg-muted/40 px-3 py-2 text-sm leading-relaxed break-words whitespace-pre-wrap">
          {item.answer}
        </p>
      )}
      {item.route === "DOC_WRITE" ? (
        <p>{gt`Document writer · Create or update a Feishu document`}</p>
      ) : item.route === "DOC_DRAFT" ? (
        <p>{gt`Document writer · Draft only, no upload`}</p>
      ) : null}
    </div>
  );
}
