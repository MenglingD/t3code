import { describe, expect, it } from "vite-plus/test";
import type { WorkflowStep } from "@t3tools/contracts";
import { reviewDecisions, reviewStage } from "./reviewProgress";

function step(
  name: string,
  status: WorkflowStep["status"] = "completed",
  result: WorkflowStep["result"] = null,
): WorkflowStep {
  return {
    name,
    kind: result === null ? "agent" : "step",
    status,
    result,
    attempts: 1,
    threadId: result === null ? name : null,
    environmentId: null,
    detail: null,
    said: null,
    startedAt: "",
    endedAt: null,
  };
}
const decision = (name: string, route: string, targets: string[], revision = 1) =>
  step(
    name + "-decision",
    "completed",
    JSON.stringify({
      text: "test",
      reason: "because",
      answer: route === "ANSWER" ? "reply" : "",
      requestId: name,
      route,
      targets,
      revision,
    }),
  );
describe("dual-review progress", () => {
  it("keeps the two reviewers of the active revision together until both finish", () => {
    const pair = [step("p2-plan-A", "running"), step("p2-plan-B")];
    expect(reviewStage([step("p1-plan-A"), ...pair])).toEqual(pair);
    expect(reviewStage([step("p1-plan-A"), step("p1-plan-B"), step("r1-work", "running")])).toEqual(
      [step("r1-work", "running")],
    );
  });
  it("distinguishes planned delivery, partial review, response, failure and replacement", () => {
    const log = [decision("entry", "FULL", ["p1-plan-A", "p1-plan-B"])];
    const last = () => reviewDecisions(log, false).at(-1)?.state;
    expect(last()).toBe("pending");
    log.push(step("p1-plan-A"));
    expect(last()).toBe("partial");
    log.push(step("p1-plan-B", "running"));
    expect(last()).toBe("sent");
    log[2] = step("p1-plan-B");
    expect(last()).toBe("replied");
    log[2] = step("p1-plan-B", "failed");
    expect(last()).toBe("failed");
    log.push(
      decision("r1-update-1", "WORKER", ["r1-work"]),
      decision("r1-update-2", "FULL", ["p2-plan-A", "p2-plan-B"], 2),
    );
    expect(reviewDecisions(log, false).at(-2)?.state).toBe("superseded");
    expect(reviewDecisions(log, true).at(-1)?.state).toBe("closed");
  });
  it("shows answers, ignores malformed records and never treats a route as a receipt", () => {
    const bad = [
      step("entry-route", "completed", "WORKER"),
      step("entry-decision", "completed", "{}"),
      step("r1-update-1-decision", "completed", "truncated"),
    ];
    expect(reviewDecisions(bad, false)).toEqual([]);
    const answer = decision("entry", "ANSWER", []);
    expect(reviewDecisions([...bad, answer], true)[0]).toMatchObject({
      answer: "reply",
      state: "answered",
    });
    const waiting = step("r1-work", "running");
    expect(
      reviewDecisions(
        [decision("entry", "WORKER", ["r1-work"]), { ...waiting, threadId: null }],
        false,
      )[0]?.state,
    ).toBe("pending");
  });
});
