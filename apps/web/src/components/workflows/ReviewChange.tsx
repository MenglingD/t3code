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

async function sendUpdate(environmentId: EnvironmentId, runId: string, key: string, value: string) {
  const id = await submitReviewChange(runId, key, value);
  return id ? readReceipt(environmentId, id) : "unknown";
}

export function ReviewChange({
  environmentId,
  run,
  asking,
  route,
  ready,
}: {
  environmentId: EnvironmentId;
  run: WorkflowRun;
  asking: boolean;
  route: unknown;
  ready: boolean;
}) {
  const gt = useGT();
  const primary = usePrimaryEnvironmentId();
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canRun = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const [opened, setOpened] = useState(false);
  const [text, setText] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<{ text: string; key: string } | null>(null);
  const pending = useRef(false);
  const active = ready && run.endedAt === null && !asking;
  const submit = async () => {
    const value = text.trim();
    if (
      !active ||
      !value ||
      pending.current ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      !readEnvironmentScope(environmentId, AuthTerminalOperateScope)
    )
      return;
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
    const status = await sendUpdate(environmentId, run.runId, request.current.key, value).catch(
      () => "unknown" as const,
    );
    pending.current = false;
    setBusy(false);
    if (status === "queued") {
      request.current = null;
      setText("");
      setOpened(false);
      setNotice(gt`Update received. The coordinator will route it after the current step.`);
    } else if (status === "closed") {
      setNotice(gt`This task is no longer accepting changes. Your text is still here.`);
    } else setNotice(gt`Update unconfirmed. Retry the same text to avoid a duplicate.`);
  };
  if (
    !isReviewDesktop() ||
    environmentId !== primary ||
    !canOperate ||
    !canRun ||
    (!active && !opened)
  )
    return null;
  return (
    <div className="mt-2 max-w-3xl space-y-1.5 text-xs text-muted-foreground" data-review-change>
      {route === "READ" ? (
        <p>{gt`Read-only question · Worker`}</p>
      ) : route === "FULL" ? (
        <p>{gt`Full review · Plan, work and verify`}</p>
      ) : route === "ORDER" || route === "REPORT" || route === "CHECK" ? (
        <p>{gt`Minor adjustment · Same worker, then result review`}</p>
      ) : null}
      {opened ? (
        <>
          <Textarea
            size="sm"
            rows={2}
            aria-label={gt`Update requirements`}
            value={text}
            readOnly={busy}
            onChange={(event) => {
              setText(event.currentTarget.value);
              setNotice(null);
            }}
            placeholder={gt`Describe what should change or replace an earlier requirement…`}
          />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="me-auto min-w-32 flex-1">
              {asking
                ? gt`Use Adjust in the open question to revise the plan.`
                : !active
                  ? gt`This task is no longer accepting changes. Your text is still here.`
                  : gt`Minor changes go to the same worker after the current step. A new goal or acceptance criteria require another plan review.`}
            </span>
            <Button
              size="xs"
              variant="ghost-muted"
              type="button"
              disabled={busy}
              onClick={() => {
                setOpened(false);
                setNotice(null);
              }}
            >{gt`Close`}</Button>
            <Button
              size="xs"
              type="button"
              disabled={!active || busy || !text.trim()}
              onClick={() => void submit()}
            >
              {busy ? gt`Submitting…` : gt`Submit update`}
            </Button>
          </div>
        </>
      ) : (
        <Button
          size="xs"
          type="button"
          variant="outline"
          onClick={() => {
            setOpened(true);
            setNotice(null);
          }}
        >{gt`Update requirements`}</Button>
      )}
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
