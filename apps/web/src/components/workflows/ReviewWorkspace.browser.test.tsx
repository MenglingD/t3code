import { EnvironmentId, type WorkflowRun, type WorkflowStep } from "@t3tools/contracts";
import { buildWorkflowTimeline } from "@t3tools/client-runtime/workflows";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { ReviewChat } from "./ReviewChange";
import {
  attachReviewResult,
  chatReviewMessages,
  conversationRunIds,
  reviewTransfer,
  reviewCanReceive,
} from "./reviewConversation";
import { projectComposerContextForProvider } from "@t3tools/shared/composerContextReferences";
import { reviewHistory } from "./reviewContext";
import { ReviewWorkspaceView } from "./ReviewWorkspace";

const local = EnvironmentId.make("local");
const submit = vi.fn(async (_key: string, _text: string) => 403);
const now = "2026-12-24T01:05:00Z";
const run: WorkflowRun = {
  runId: "demo",
  workflow: "dual-review",
  title: "Review",
  status: "running",
  version: 10,
  detail: null,
  result: null,
  pauses: 0,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: now,
  updatedAt: now,
  endedAt: null,
};
function step(name: string, result: WorkflowStep["result"] = null): WorkflowStep {
  return {
    name,
    kind: result === null ? "agent" : "step",
    status: result === null ? "running" : "completed",
    attempts: 1,
    startedAt: now,
    endedAt: result === null ? null : now,
    detail: null,
    threadId: result === null ? name : null,
    environmentId: null,
    result,
    said: null,
  };
}
const entry = step(
  "entry-decision",
  JSON.stringify({
    text: "修复重复派工，检查旧预设迁移。",
    route: "FULL",
    answer: "",
    reason: "任务涉及派工逻辑和历史兼容性，A、B 独立评审。",
    requestId: "",
    revision: 1,
    targets: ["p1-plan-A", "p1-plan-B"],
  }),
);
const open = step("open-changes", true);
const view = (steps: WorkflowStep[], onOpenThread = vi.fn(), asking = false) => {
  const beats = buildWorkflowTimeline({
    steps,
    run,
    children: [],
    nowMs: Date.parse(now),
  }).rows.filter((b) => b.kind !== "quick");
  return (
    <div className="@container/feed mx-auto max-w-5xl bg-background p-4 text-foreground">
      <ReviewWorkspaceView
        send={submit}
        run={run}
        steps={steps}
        environmentId={local}
        onOpenThread={onOpenThread}
        beats={beats}
        asking={asking}
        card={(beat) => (
          <p className="text-sm">
            {beat.name.endsWith("-A")
              ? "已核对需求和现有实现，正在检查同一草稿的重试行为。"
              : beat.name.endsWith("-B")
                ? "正在验证两位评审意见不一致时的处理路径。"
                : "正在运行回归测试。"}
          </p>
        )}
      >
        {null}
      </ReviewWorkspaceView>
    </div>
  );
};
it("keeps the global draft and follows the stage while explicitly opening a single reviewer", async () => {
  const onOpen = vi.fn();
  const review = [open, entry, step("p1-plan-B"), step("p1-plan-A")];
  await using screen = await render(view(review, onOpen), { locale: "zh" });
  await expect.element(screen.getByText("已转交，等待回应")).toBeVisible();
  const field = screen.getByRole("textbox");
  await field.fill("先检查进度");
  const stageNames = () =>
    Array.from(screen.container.querySelectorAll("[data-step]"), (e) =>
      e.getAttribute("data-step"),
    );
  expect(stageNames()).toEqual(["p1-plan-A", "p1-plan-B"]);
  await screen.getByRole("button", { name: "评审者 A" }).click();
  expect(onOpen).toHaveBeenCalledExactlyOnceWith({ environmentId: null, threadId: "p1-plan-A" });
  const work = [
    ...review.map((s) => ({ ...s, status: "completed" as const, endedAt: now })),
    step("r1-work"),
  ];
  await screen.rerender(view(work, onOpen));
  expect(stageNames()).toEqual(["r1-work"]);
  await expect.element(field).toHaveValue("先检查进度");
  await expect.element(screen.getByText("已回应")).toBeVisible();
  expect(onOpen).toHaveBeenCalledTimes(1);
  await field.click();
  await userEvent.keyboard("{Enter}");
  await expect.element(screen.getByText(/HTTP 403/)).toBeVisible();
  await expect.element(field).toHaveValue("先检查进度");
  await screen.getByRole("button", { name: "发送给工作流" }).click();
  expect(submit.mock.calls[1]).toEqual(submit.mock.calls[0]);
  await screen.rerender(view(work, onOpen, true));
  await expect.element(screen.getByRole("button", { name: "发送给工作流" })).toBeDisabled();
});
it("shows an actual answer in the workflow chat without a worker", async () => {
  const decision = step(
    "entry-decision",
    JSON.stringify({
      text: "主审是谁？",
      route: "ANSWER",
      answer: "由协调者负责定案。",
      reason: "可以直接回复",
      targets: [],
      revision: 1,
      requestId: "",
    }),
  );
  await using screen = await render(view([open, decision]), { locale: "zh" });
  await expect.element(screen.getByText("由协调者负责定案。")).toBeVisible();
  expect(screen.container.querySelectorAll("[data-step]")).toHaveLength(0);
});

it("changes the reviewer layout without opening any role or losing a draft", async () => {
  const onOpen = vi.fn();
  const { innerWidth, innerHeight } = window;
  await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
  await page.viewport(1200, 800);
  await using screen = await render(
    view([open, entry, step("p1-plan-B"), step("p1-plan-A")], onOpen),
    { locale: "zh" },
  );
  const field = screen.getByRole("textbox");
  await field.fill("等两份意见出来再定案");
  const cards = () =>
    Array.from(screen.container.querySelectorAll("[data-step]"), (e) =>
      e.getAttribute("data-step"),
    );
  expect(cards()).toEqual(["p1-plan-A", "p1-plan-B"]);
  await screen.getByRole("button", { name: "左右并排" }).click();
  expect(screen.container.querySelector('[data-review-layout="side"]')).not.toBeNull();
  await page.viewport(450, 800);
  await expect.element(screen.getByRole("button", { name: "左右并排" })).toBeDisabled();
  expect(screen.container.querySelector('[data-review-layout="stack"]')).not.toBeNull();
  await page.viewport(1200, 800);
  await expect
    .element(screen.getByRole("button", { name: "左右并排" }))
    .toHaveAttribute("aria-pressed", "true");
  await screen.getByRole("button", { name: "单独查看评审 B" }).click();
  expect(cards()).toEqual(["p1-plan-B"]);
  await screen.getByRole("button", { name: "上下双栏" }).click();
  expect(cards()).toEqual(["p1-plan-A", "p1-plan-B"]);
  await expect.element(field).toHaveValue("等两份意见出来再定案");
  expect(onOpen).not.toHaveBeenCalled();
});

it("continues a finished review without replaying the old assignment or losing a rejected draft", async () => {
  const ended = {
    ...run,
    endedAt: now,
    status: "completed" as const,
    result: { result: "plan-only", rounds: 0, summary: "保留旧预设，新增可调整的分栏。" },
  };
  const history = reviewHistory(ended, [entry, step("r1-dispatch", "private agent instructions")]);
  expect(history).toContain("保留旧预设");
  expect(history).toContain("修复重复派工");
  expect(history).not.toContain("private agent instructions");
  const next = vi.fn();
  const send = vi
    .fn(
      async (
        _key: string,
        _value: string,
        _approve?: boolean,
      ): Promise<403 | { started: string }> => ({ started: "continuation" }),
    )
    .mockResolvedValueOnce(403);
  await using screen = await render(
    <ReviewChat
      run={ended}
      send={send}
      onSelectRun={next}
      canContinue
      approvePlan
      asking={false}
      ready={false}
    />,
    { locale: "zh" },
  );
  const field = screen.getByRole("textbox");
  const text = "这个结论有测试依据吗？";
  await field.fill(text);
  const submit = screen.getByRole("button", { name: "继续对话" });
  await submit.click();
  await expect.element(field).toHaveValue(text);
  expect(next).not.toHaveBeenCalled();
  await submit.click();
  await vi.waitFor(() => expect(next).toHaveBeenCalledExactlyOnceWith("continuation"));
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  expect(send.mock.calls[0]).toEqual([expect.any(String), text, true]);
});

it("keeps review details on the correct chat and transfers only the finished result once", () => {
  const subject = {
    kind: "thread",
    key: "main",
    title: "",
    url: null,
    address: { threadId: "main" },
  };
  const linked = { ...run, subject };
  const result = { summary: "One verified outcome." };
  const done = { ...linked, status: "completed" as const, endedAt: now, result };
  expect(conversationRunIds("main", [run.runId], [linked])).toEqual([run.runId]);
  expect(conversationRunIds("other", [], [linked])).toEqual([]);
  const steps = [
    open,
    entry,
    { ...step("p1-plan-A"), status: "completed" as const, result: "A-private" },
    { ...step("p1-plan-B"), status: "completed" as const, result: "B-private" },
    step("r1-work"),
  ];
  const detail = { run: linked, steps, references: [] };
  expect(reviewCanReceive(detail)).toBe(true);
  expect(chatReviewMessages(detail, "Worker").at(-1)?.review?.worker?.threadId).toBe("r1-work");
  const queued = [{ runId: run.runId, requestId: "id2", text: "补充测试命令", at: now }];
  const pending = chatReviewMessages(detail, "Worker", queued);
  expect(pending.find((m) => m.text === queued[0]!.text)?.review?.waiting).toBe("queued");
  const handled = step(
    "r1-update-1-decision",
    JSON.stringify({
      text: queued[0]!.text,
      requestId: "id2",
      route: "WORKER",
      revision: 1,
      targets: ["r1-update-1-sync"],
      reason: "补充",
      answer: "",
    }),
  );
  const received = chatReviewMessages(
    { ...detail, steps: [...steps, handled] },
    "Worker",
    queued,
  ).filter((m) => m.text === queued[0]!.text);
  expect(received).toHaveLength(1);
  expect(received[0]?.review?.waiting).toBeUndefined();
  const finished = { ...detail, run: done };
  expect(reviewCanReceive(finished)).toBe(false);
  expect(chatReviewMessages(finished, "done").map((m) => m.text)).toEqual([
    "修复重复派工，检查旧预设迁移。",
    result.summary,
  ]);
  for (const transfer of [
    reviewTransfer(detail, null, false),
    reviewTransfer(finished, now, false),
    reviewTransfer(finished, null, true),
  ])
    expect(transfer).toBeNull();
  const info = reviewTransfer(finished, null, false);
  const sent = attachReviewResult(
    { text: "Explain that result", context: undefined },
    info,
    "Workflow result",
  );
  const wire = projectComposerContextForProvider({
    text: sent.text,
    records: sent.context?.records ?? [],
  });
  expect(wire).toContain(result.summary);
  expect(wire).not.toContain("A-private");
  expect(wire).not.toContain("B-private");
  expect(
    attachReviewResult({ text: "/compact", context: undefined }, info, "Workflow result").text,
  ).toBe("/compact");
});
