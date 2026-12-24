import type { WorkflowStep } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const Decision = Schema.Struct({
  text: Schema.String,
  route: Schema.Literals(["ANSWER", "WORKER", "FULL", "DOC_WRITE", "DOC_DRAFT", "STOP"]),
  answer: Schema.String,
  reason: Schema.String,
  revision: Schema.Number,
  requestId: Schema.String,
  targets: Schema.Array(Schema.String),
});
const parse = Schema.decodeUnknownOption(Schema.fromJsonString(Decision));
type Delivery =
  | "answered"
  | "stopped"
  | "pending"
  | "partial"
  | "sent"
  | "replied"
  | "failed"
  | "superseded"
  | "closed";
export type ReviewDecision = typeof Decision.Type & { key: string; state: Delivery };

// Use the run's ordered journal, including completed peers of a still running reviewer.
// Opening a separate thread does not change this selection.
export function reviewStage<T extends Pick<WorkflowStep, "name" | "status"> & { kind: string }>(
  items: readonly T[],
): T[] {
  const agents = items.filter((item) => item.kind === "agent");
  const active = agents.findLast((item) => item.status === "running") ?? agents.at(-1);
  if (!active) return [];
  const pair = /^(p\d+-plan-)[AB]$/.exec(active.name)?.[1];
  if (!pair) return [active];
  return agents
    .filter((item) => item.name === pair + "A" || item.name === pair + "B")
    .sort((a, b) => a.name.localeCompare(b.name));
}

// A classification is only an intention. Confirm it from the target step and its thread.
export function reviewDecisions(steps: readonly WorkflowStep[], ended: boolean): ReviewDecision[] {
  const byName = new Map(steps.map((s) => [s.name, s]));
  const log = steps.flatMap((s) => {
    if (
      s.kind !== "step" ||
      s.status !== "completed" ||
      !s.name.endsWith("-decision") ||
      typeof s.result !== "string"
    )
      return [];
    const decision = parse(s.result);
    return decision._tag === "Some" ? [{ key: s.name, ...decision.value }] : [];
  });
  const latest = log.at(-1)?.revision ?? 0;
  return log.map((d) => {
    const reached = d.targets.flatMap((name) => {
      const receiver = byName.get(name);
      return receiver?.kind === "agent" && (receiver.threadId || receiver.status !== "running")
        ? [receiver]
        : [];
    });
    const complete = reached.length > 0 && reached.length === d.targets.length;
    const state: Delivery =
      d.route === "ANSWER"
        ? "answered"
        : d.route === "STOP"
          ? "stopped"
          : reached.some((s) => s.status === "failed")
            ? "failed"
            : complete && reached.every((s) => s.status === "completed")
              ? "replied"
              : d.revision < latest
                ? "superseded"
                : ended
                  ? "closed"
                  : complete
                    ? "sent"
                    : reached.length
                      ? "partial"
                      : "pending";
    return { ...d, state };
  });
}
