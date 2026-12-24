import * as NodeAssert from "node:assert";

const assert = NodeAssert.strict;

const sync = (f) => ({ run: f });
const effectGen =
  (f) =>
  (...args) =>
    sync(() => {
      const ctx = f(...args);
      let ret = ctx.next();
      while (!ret.done) ret = ctx.next(ret.value.run());
      return ret.value;
    });
const proto = {
  *[Symbol.iterator]() {
    return yield this;
  },
};
const wrap = (o) => Object.setPrototypeOf(o, proto);
const action = (f) => wrap(sync(f));
const gen =
  (f) =>
  (...args) =>
    wrap(effectGen(f)(...args));
globalThis.Effect = {
  gen: (f) => gen(f)(),
  fn: gen,
  sync: action,
  succeed: (x) => action(() => x),
  all: (arr) => action(() => arr.map((e) => e.run())),
};
globalThis.Schema = {
  Struct: (x) => x,
  Literals: (x) => x,
  Union: (x) => x,
  optional: (x) => x,
  String: "S",
  Boolean: "B",
  Array: (x) => [x],
  Number: "N",
};
globalThis.Option = { isNone: (o) => o == null };
let sim;
const versions = new Map();
globalThis.T3 = {
  workflow: (name, options, run) => {
    const wf = { name, options, run };
    versions.set(options.version, wf);
    return wf;
  },
  within: (_pool, _options, body) => body,
  skip: (reason) =>
    action(() => {
      throw Error("Skipped " + reason);
    }),
  webhook: (name, opts) => ({ name, ...opts }),
  WebhookRequest: {},
  ask: (key) =>
    action(() => {
      sim.steps.push(key);
      return { value: { choice: sim.answers?.shift() ?? "调整", reason: "New request" } };
    }),
  title: () => action(() => {}),
  subject: (ref) =>
    action(() => {
      sim.subject = ref;
    }),
  tags: () => action(() => {}),
  store: {
    transaction: (effect) => effect,
    entry: (key) => ({
      get: action(() => (sim.data.has(key) ? { value: sim.data.get(key) } : null)),
      set: (v) =>
        action(() => {
          sim.data.set(key, v);
        }),
      delete: action(() => sim.data.delete(key)),
    }),
    entries: (prefix) =>
      action(() => {
        if (sim.inject && !sim.injected && sim.steps.includes(sim.injectAt ?? "r1-work")) {
          sim.injected = true;
          sim.data.set(prefix + "01", sim.note ?? "new revision");
        }
        for (const [index, change] of (sim.messages ?? []).entries()) {
          if (sim.steps.includes(change.at)) sim.data.set(prefix + "msg-" + index, change.text);
        }
        return [...sim.data]
          .filter(([k]) => k.startsWith(prefix))
          .map(([key, value]) => ({ key, value }));
      }),
  },
  stop: (reason) =>
    action(() => {
      throw Error("Stopped " + reason);
    }),
  agent: (k, o) =>
    action(() => {
      assert(!sim.steps.includes(k), "duplicate model step " + k);
      sim.steps.push(k);
      let v = "PASS";
      if (sim.desktop) {
        sim.calls.set(k, o);
        if (k.endsWith("-plan-A") || k.endsWith("-plan-B")) {
          const flag =
            sim.updateUI && k.startsWith("p2-") ? "YES" : k.endsWith("-A") ? sim.voteA : sim.voteB;
          v = "Plan\nUI=" + flag;
        }
        if (sim.failFirst && (k === "r1-review-A" || k === "r1-A-reads-B")) v = "FIX";
        if (sim.noOutput && k.endsWith("-ui")) v = "";
      }
      if (sim.empty && k === "p1-plan-A") v = "";
      if (sim.mismatch && k === "p1-sign-A") v = "FIX";
      if (sim.fix && k === "r1-A-reads-B") v = "FIX";
      if (sim.fail && k.endsWith("-qa")) v = "FIX";
      if (sim.replan && k === "r1-B-reads-A") v = "REPLAN";
      if (sim.interrupt && k === "r1-B-reads-A") v = "ESCALATE";
      if (k.endsWith("-merge") && sim.desktop)
        v = "Agreed plan " + k + (o.brief.includes("New request") ? " with New request" : "");
      if (sim.replies?.[k] !== undefined) v = sim.replies[k];
      if (sim.rejectPlans && k.endsWith("-sign-B")) v = "Invalid plan\nFIX";
      if (sim.failRound && k === "r1-B-reads-A") v = "Fix a missing case\nFIX";
      if (sim.allFail && k.startsWith("r") && k.endsWith("-B-reads-A"))
        v = "Missing test coverage\nFIX";

      if (k.endsWith("-work")) sim.orders.push(o.brief);
      if (o.thread) assert(!("runtimeMode" in o), k + " must inherit the parent thread mode");
      else if (sim.legacy) {
        assert.equal(
          o.runtimeMode,
          k.endsWith("-work") ? "auto-accept-edits" : "approval-required",
          k,
        );
      } else assert.equal(o.runtimeMode, sim.expectedModes?.[k] ?? "full-access", k);
      if (!o.thread && !sim.desktop) {
        assert.equal(o.model.options[0].value, "xhigh");
        if (k.endsWith("-merge") || k.endsWith("-work")) assert.equal(o.model.model, "gpt-6.2-sol");
      }
      return { thread: o.thread ?? { threadId: k }, value: v };
    }),
  step: (key, options, effect) =>
    action(() => {
      assert(!sim.steps.includes(key), "replay duplicate " + key);
      sim.steps.push(key);
      const value = effect.run();
      if (typeof value === "string" && sim.audit)
        sim.audit.set(key, key.endsWith("-route") ? value : JSON.parse(value));
      return value;
    }),
};
const runtime = await import("./workflows/dual-review.ts");
// Replay existing journals under their own definitions. Only the current version has a trigger.
const current = runtime.default;
const wf = {
  ...versions.get(7),
  options: { ...versions.get(7).options, triggers: current.options.triggers },
};
function run(settings = {}, input = {}) {
  sim = { data: new Map(), steps: [], orders: [], ...settings };
  return wf
    .run({ project: process.cwd(), goal: "test", acceptance: "test", ...input }, { id: "local" })
    .run();
}
assert.equal(wf.options.version, 7);
assert.equal(wf.name, "dual-review");
assert.equal(run().rounds, 1);
assert.equal(run({}, { afterFirst: true }).rounds, 2);
assert(sim.orders[1].includes("New request"));
assert.equal(run({ inject: true }).rounds, 2);
assert(sim.orders[1].includes("new revision"));
assert.equal(run({ mismatch: true }).rounds, 1);
assert(sim.steps.includes("p2-merge"));
assert.equal(run({ fix: true }).rounds, 2);
assert.equal(run({ replan: true }).rounds, 2);
assert(sim.steps.includes("p2-merge"));
assert.equal(run({ interrupt: true }).rounds, 2);
assert(sim.steps.includes("p2-merge"));
assert.throws(() => run({ fail: true }), /Stopped/);
assert.equal(sim.orders.length, 3);
assert.throws(() => run({ empty: true }), /Stopped/);
assert.throws(() => run({}, { project: "/" }), /Stopped/);
console.log("Offline control-flow checks passed (10 scenarios).");

function checkDesktop({
  voteA = "NO",
  voteB = "NO",
  ui = "auto",
  qa = false,
  afterFirst = false,
  updateUI = false,
  failFirst = false,
  noOutput = false,
  nativeGoal = false,
  approvePlan = false,
  maxRounds = 3,
  expectedRounds = 1,
  ...flags
} = {}) {
  const roleNames = ["coordinator", "worker", "plannerA", "plannerB", "reviewerA", "reviewerB"];
  if (flags.customWriter) roleNames.push("documentWriter");
  if (qa) roleNames.push("qa");
  if (ui !== "never") roleNames.push("designer");
  const roles = Object.fromEntries(
    roleNames.map((role) => [
      role,
      {
        selection: {
          instanceId: "codex",
          model: "model-" + role,
          options: [{ id: "reasoningEffort", value: "high" }],
        },
        instruction: "focus-for-" + role,
        ...(flags.modes?.[role] ? { runtimeMode: flags.modes[role] } : {}),
      },
    ]),
  );
  if (flags.lead) {
    delete roles.reviewerA;
    delete roles.reviewerB;
  }
  const body = {
    project: process.cwd(),
    goal: flags.goal ?? "test",
    ...(flags.chatThreadId !== undefined ? { chatThreadId: flags.chatThreadId } : {}),
    ...(flags.chatContext !== undefined ? { chatContext: flags.chatContext } : {}),
    ...(flags.previous ? { previous: flags.previous } : {}),
    ...(flags.preset ? { preset: flags.preset } : {}),
    acceptance: flags.acceptance ?? "test",
    ui,
    roles,
    afterFirst,
    approvePlan,
    maxRounds,
    nativeGoal,
    key: "0b581944-aae0-47e8-adb7-06613bc9299c",
  };
  const request = {
    method: "POST",
    query: "",
    headers: {
      origin: "t3code://app",
      host: "127.0.0.1:49734",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  };
  if (flags.packaged) {
    delete request.headers.origin;
    request.headers["user-agent"] =
      "Mozilla/5.0 T3CodeBeta/0.1.17 Chrome/152.0 Electron/44.12.2 Safari/537.36";
    request.headers.accept = "application/vnd.t3code.dual-review+json";
  }
  const key = wf.options.triggers[0].key;
  assert.equal(key(request), key(request));
  if (flags.packaged) {
    for (const headers of [
      { "user-agent": "Mozilla/5.0" },
      { origin: "null" },
      { accept: "*/*" },
      { host: "other.example:49734" },
      { "sec-fetch-site": "cross-site" },
      { "x-t3-relay-delivery-id": "external" },
      { "x-forwarded-host": "outside.invalid" },
      { authorization: "redacted" },
    ])
      assert.throws(
        () => key({ ...request, headers: { ...request.headers, ...headers } }),
        /Direct local/,
      );
  }
  assert.notEqual(
    key(request),
    key({ ...request, body: JSON.stringify({ ...body, nativeGoal: !nativeGoal }) }),
  );
  assert.throws(() => key({ ...request, body: JSON.stringify({ ...body, nativeGoal: "false" }) }));
  assert.throws(() =>
    key({ ...request, headers: { ...request.headers, origin: "https://other.example" } }),
  );
  assert.throws(() =>
    key({
      ...request,
      body: JSON.stringify({ ...body, roles: { ...roles, plannerA: roles.plannerB } }),
    }),
  );
  sim = {
    data: new Map(),
    steps: [],
    orders: [],
    desktop: true,
    calls: new Map(),
    voteA,
    voteB,
    updateUI,
    failFirst,
    noOutput,
    audit: new Map(),
    ...flags,
  };
  if (flags.lead)
    return (flags.version ? versions.get(flags.version) : current)
      .run(request, { id: "local" })
      .run();
  const result = wf.run(request, { id: "local" }).run();
  if (flags.readOnly) {
    assert.equal(result.result, "read-only");
    assert.deepEqual([...sim.calls.keys()], ["entry-triage", "quick-read"]);
    assert(sim.calls.get("quick-read").brief.includes("禁止修改"));
    assert.equal(sim.orders.length, 0);
    assert.equal(sim.data.has("dual-review/local/open"), false);
    return result;
  }
  const evidencePrefix = (r) => {
    const n = sim.audit.get(r + "-verdict")?.workerUpdates;
    return n ? r + "-recheck-" + n : r;
  };
  const modelOf = (key) => sim.calls.get(key)?.model.model;
  for (const [step, role] of [
    ["p1-plan-A", "plannerA"],
    ["p1-plan-B", "plannerB"],
    ["p1-merge", "coordinator"],
    ["r1-work", "worker"],
    [evidencePrefix("r1") + "-review-A", "reviewerA"],
    [evidencePrefix("r1") + "-review-B", "reviewerB"],
  ]) {
    assert.equal(modelOf(step), "model-" + role);
    assert(sim.calls.get(step).brief.includes("focus-for-" + role));
    if (role !== "worker") assert(sim.calls.get(step).brief.includes("只读，不做任何修改。"));
  }
  assert.equal(modelOf(evidencePrefix("r1") + "-qa"), qa ? "model-qa" : undefined);
  const hasUI = ui === "always" || (ui === "auto" && voteA === "YES" && voteB === "YES");
  assert.equal(modelOf("p1-ui"), hasUI ? "model-designer" : undefined);
  if (hasUI) {
    assert(sim.calls.get("p1-ui").brief.includes("只读，不做任何修改。"));
    assert(sim.calls.get("p1-merge").brief.includes("designBrief"));
    assert(sim.calls.get("r1-work").brief.includes("designBrief"));
  }
  if (updateUI) {
    assert.equal(modelOf("p2-ui"), "model-designer");
    assert(sim.calls.get("p2-ui").brief.includes("New request"));
  }
  assert.equal(result.result, "accepted");
  assert.equal(result.rounds, (afterFirst && !flags.answers) || failFirst ? 2 : expectedRounds);
  assert(result.summary.trim());
  assert.deepEqual(Object.keys(result), ["summary", "rounds", "result"]);
  for (let i = 1; i <= result.rounds; i++) {
    const r = "r" + i;
    const dispatch = sim.audit.get(r + "-dispatch");
    const matches = [...sim.audit].filter(
      ([k, v]) =>
        k.endsWith("-plan-verdict") && v.approved && v.round === i && v.planId === dispatch.planId,
    );
    assert.equal(matches.length, 1);
    const [step, approved] = matches[0];
    const prefix = step.split("-")[0];
    const brief = sim.calls.get(r + "-work").brief;
    assert.equal(brief.startsWith("/goal "), nativeGoal);
    assert.equal(dispatch.nativeGoal, nativeGoal);
    assert.equal(brief, approved.signedPrompt);
    assert.equal(brief, dispatch.instructions);
    assert.deepEqual(approved.votes, ["PASS", "PASS"]);
    assert(brief.includes("focus-for-worker") && brief.includes("MCP") && brief.includes("CLI"));
    for (const side of ["A", "B"]) {
      const sign = prefix + "-sign-" + side;
      assert(sim.calls.get(sign).brief.endsWith(brief));
      assert(sim.steps.indexOf(sign) < sim.steps.indexOf(r + "-work"));
      assert(
        sim.steps.indexOf(r + "-work") < sim.steps.indexOf(evidencePrefix(r) + "-review-" + side),
      );
    }
    if (i > 1)
      assert(sim.steps.indexOf("r" + (i - 1) + "-verdict") < sim.steps.indexOf(prefix + "-plan-A"));
  }
  return result;
}
checkDesktop();
assert(!sim.steps.includes("p1-approve") && !sim.steps.includes("r1-change"));
checkDesktop({ voteA: "YES", voteB: "YES" });
checkDesktop({ voteA: "YES" });
checkDesktop({ voteA: "", voteB: "YES" });
checkDesktop({ ui: "never", voteA: "YES", voteB: "YES" });
checkDesktop({ ui: "always", qa: true });
checkDesktop({ qa: true });
checkDesktop({ afterFirst: true, updateUI: true });
checkDesktop({ failFirst: true });
assert.throws(() => checkDesktop({ ui: "always", noOutput: true }), /Stopped/);
console.log("Role and routing checks passed (10 scenarios).");

checkDesktop({ nativeGoal: true });
checkDesktop({ nativeGoal: true, failRound: true, expectedRounds: 2 });
assert(sim.calls.get("p2-plan-A").brief.includes("Fix a missing case"));
assert(sim.calls.get("p2-plan-B").brief.includes("Fix a missing case"));
assert(!sim.calls.get("r2-work").thread);
checkDesktop({ nativeGoal: true, afterFirst: true });
assert(sim.steps.indexOf("r1-change") > sim.steps.indexOf("r1-synthesis"));
assert(sim.orders[1].includes("New request"));
checkDesktop({ nativeGoal: true, approvePlan: true, answers: ["调整", "继续"] });
assert(sim.steps.includes("p1-approve") && sim.steps.includes("p2-approve"));
assert(sim.orders[0].includes("p2-merge") && sim.orders[0].includes("New request"));
assert.throws(
  () => checkDesktop({ nativeGoal: true, rejectPlans: true, answers: ["停止"] }),
  /Stopped/,
);
assert.equal(sim.orders.length, 0);
assert.throws(
  () => checkDesktop({ nativeGoal: true, replies: { "p1-merge": "大".repeat(4001) } }),
  /4000/,
);
assert.equal(sim.orders.length, 0);
checkDesktop({ failRound: true, expectedRounds: 2 });
checkDesktop({
  replies: { "r1-review-A": "Concern\nFIX", "r1-A-reads-B": "Resolved by evidence\nPASS" },
});
checkDesktop({ replies: { "r1-synthesis": "FIX" } });
checkDesktop({ replies: { "r1-review-A": "" }, expectedRounds: 2 });
checkDesktop({ replies: { "r1-work": "" }, expectedRounds: 2 });
checkDesktop({ inject: true, injectAt: "r1-synthesis", expectedRounds: 2 });
assert(sim.calls.get("p2-plan-B").brief.includes("new revision"));
checkDesktop({ inject: true, injectAt: "p1-sign-A", expectedRounds: 1 });
assert(sim.orders[0].includes("p2-merge"));
checkDesktop({ afterFirst: true, answers: ["继续"] });
checkDesktop({ replies: { "r1-A-reads-B": "FIX", "r2-B-reads-A": "REPLAN" }, expectedRounds: 3 });
for (const limit of [2, 3]) {
  assert.throws(
    () => checkDesktop({ nativeGoal: true, allFail: true, maxRounds: limit }),
    /未验收/,
  );
  assert.equal(sim.orders.length, limit);
  assert(sim.audit.get("final-unaccepted").message.includes("Missing test coverage"));
  assert.equal(sim.audit.get("final-unaccepted").result, "unaccepted");
}
for (const version of [2, 3]) {
  sim = { data: new Map(), steps: [], orders: [], fix: true, legacy: true };
  const accepted = versions
    .get(version)
    .run({ project: process.cwd(), goal: "prior", acceptance: "test" }, { id: "legacy" })
    .run();
  assert.equal(accepted.rounds, 2);
  assert(!sim.steps.includes("p2-plan-A"));
}
console.log("Full-cycle, signed prompt, goal and legacy checks passed (19 scenarios).");

// Protocol responses are explicit fixtures. These checks test dispatch and precedence,
// independently of any model's ability to classify a particular sentence.
checkDesktop({ readOnly: true, replies: { "entry-triage": "READ", "quick-read": "Three rows." } });
checkDesktop({ replies: { "entry-triage": "READ", "quick-read": "Needs edits.\nREPLAN" } });
assert.equal(sim.audit.get("entry-escalated-route"), "FULL");
checkDesktop({
  replies: { "entry-triage": "READ", "quick-read": "Three rows." },
  inject: true,
  injectAt: "quick-read",
});
assert(sim.calls.get("p1-plan-A").brief.includes("new revision"));
for (const forced of [{ nativeGoal: true }, { approvePlan: true, answers: ["继续"] }]) {
  checkDesktop({ ...forced, replies: { "entry-triage": "READ" } });
  assert(!sim.calls.has("entry-triage"));
  assert.equal(sim.audit.get("entry-route"), "FULL");
}
for (const [mode, arrived, note] of [
  ["REPORT", "r1-work", "Use bullet points in the reply."],
  ["ORDER", "r1-qa", "Inspect the existing cases in reverse order."],
  ["CHECK", "r1-synthesis", "Read the same file again."],
]) {
  checkDesktop({
    nativeGoal: true,
    maxRounds: 1,
    qa: true,
    inject: true,
    injectAt: arrived,
    note,
    replies: { "r1-update-1-triage": mode, "r1-update-1-sync": "Evidence recorded.\nSYNCED" },
  });
  const sync = sim.calls.get("r1-update-1-sync");
  assert.equal(sim.audit.get("r1-update-1-route"), mode);
  assert.equal(sync.thread.threadId, "r1-work");
  assert(!sync.brief.startsWith("/goal"));
  assert(sync.brief.includes(note));
  assert.equal(sim.orders.length, 1);
  assert(!sim.steps.includes("p2-plan-A"));
  assert(sim.audit.get("r1-verdict").passed);
  assert.equal(sim.audit.get("r1-verdict").workerUpdates, 1);
  for (const step of ["qa", "review-A", "review-B", "synthesis"])
    assert(sim.calls.get("r1-recheck-1-" + step).brief.includes(note));
  assert.equal(sim.data.has("dual-review/local/open"), false);
}
for (const vote of ["FULL", "REPORT\nFULL", "", "READ"]) {
  checkDesktop({ inject: true, expectedRounds: 2, replies: { "r1-update-1-triage": vote } });
  assert.equal(sim.audit.get("r1-update-1-route"), "FULL");
  assert(!sim.calls.has("r1-update-1-sync"));
  assert(sim.calls.get("p2-plan-B").brief.includes("new revision"));
}
checkDesktop({
  inject: true,
  expectedRounds: 2,
  note: "改变验收标准",
  replies: { "r1-update-1-triage": "REPORT" },
});
assert(!sim.calls.has("r1-update-1-triage") && !sim.calls.has("r1-update-1-sync"));
checkDesktop({
  inject: true,
  expectedRounds: 2,
  replies: { "r1-update-1-triage": "ORDER", "r1-update-1-sync": "Outside current scope\nREPLAN" },
});
assert.equal(sim.audit.get("r1-update-1-escalated-route"), "FULL");
assert(!sim.audit.get("r1-verdict").passed);
assert.throws(
  () =>
    checkDesktop({
      inject: true,
      injectAt: "r1-synthesis",
      maxRounds: 1,
      replies: { "r1-update-1-triage": "FULL" },
    }),
  /未验收/,
);
assert(sim.audit.get("final-unaccepted").message.includes("最新调整"));
sim = { data: new Map(), steps: [], orders: [], fix: true, legacy: true };
assert.equal(
  versions
    .get(4)
    .run({ project: process.cwd(), goal: "prior", acceptance: "test" }, { id: "old" })
    .run().rounds,
  2,
);
assert(sim.steps.includes("p2-plan-A") && !sim.steps.includes("open-changes"));
console.log("Adaptive routing and v4 replay checks passed (16 scenarios).");

const change = {
  type: "change",
  target: "local",
  key: "0b581944-aae0-47e8-adb7-06613bc9299c",
  text: "first",
};
const deliver = (fields = {}) => ({
  method: "POST",
  query: "",
  headers: { host: "127.0.0.1:49734", origin: "t3code://app", "content-type": "application/json" },
  body: JSON.stringify({ ...change, ...fields }),
});
const handler = wf.options.triggers[0].key;
for (const invalid of [
  { key: "oops" },
  { target: "../invalid" },
  { text: "  " },
  { text: "a".repeat(6001) },
  { text: "a\0b" },
  { roles: {} },
])
  assert.throws(() => handler(deliver(invalid)));
sim = { data: new Map(), steps: [], orders: [] };
const queue = (fields = {}) => {
  sim.steps = [];
  assert.throws(() => wf.run(deliver(fields), { id: "receipt" }).run(), /Skipped/);
  assert.deepEqual(sim.steps, ["queue-change"]);
};
queue();
assert.equal(sim.data.size, 0);
sim.data.set("dual-review/local/open", 0);
queue();
queue();
queue({ text: "conflict" });
assert.equal(sim.data.get("dual-review/local/open"), 1);
queue({ key: "2b581944-aae0-47e8-adb7-06613bc9299c", text: "second" });
assert.deepEqual([...sim.data.values()], [2, "first", "second"]);
wf.options.onEnd({}, { id: "local" }).run();
queue();
assert.equal(sim.data.size, 0);
console.log("Change validation, deduplication, ordering and closure checks passed.");

// Source: a packaged desktop strips Origin, including on local workflow requests.
checkDesktop({ packaged: true });
assert(!versions.get(6).options.triggers);
sim = { data: new Map(), steps: [], orders: [] };
assert.equal(
  versions
    .get(6)
    .run({ project: process.cwd(), goal: "prior", acceptance: "test" }, { id: "v6" })
    .run().rounds,
  1,
);
assert(!sim.steps.includes("p1-approve") && !sim.steps.includes("r1-change"));
const docGoal = "将测试结果更新到指定飞书文档";
const link = "https://acme.feishu.cn/docx/example";
const published = "更新了验证结果并回读核对。\nVERIFIED " + link;
const docReply = { "entry-triage": "DOC_WRITE", "r1-document-writer": published };
const doc = checkDesktop({ goal: docGoal, replies: docReply, packaged: true });
assert.equal(sim.audit.get("entry-route"), "DOC_WRITE");
const docCall = sim.calls.get("r1-document-writer");
assert.deepEqual(docCall.model, {
  instanceId: "codex",
  model: "gpt-6.3-astra",
  options: [{ id: "reasoningEffort", value: "max" }],
});
assert.equal(docCall.runtimeMode, "full-access");
assert(docCall.brief.includes("lark-cli") && docCall.brief.includes(docGoal));
assert(sim.steps.indexOf("r1-verdict") < sim.steps.indexOf("r1-document-writer"));
assert(sim.calls.get("r1-work").brief.includes("不得写入飞书"));
assert(doc.summary.includes(link));
checkDesktop({ goal: "完成测试", acceptance: docGoal, replies: docReply });
assert(sim.calls.has("r1-document-writer"));
assert.throws(
  () => checkDesktop({ goal: docGoal, replies: { "entry-triage": "DOC_WRITE or READ" } }),
  /Stopped/,
);
assert(!sim.calls.has("r1-work") && !sim.calls.has("r1-document-writer"));
const draft = checkDesktop({
  goal: "为飞书起草周报，不要上传",
  customWriter: true,
  replies: { "entry-triage": "DOC_DRAFT", "r1-document-writer": "周报草稿\nDRAFT" },
});
assert(draft.summary.includes("周报草稿"));
assert.equal(sim.calls.get("r1-document-writer").model.model, "model-documentWriter");
assert(sim.calls.get("r1-document-writer").brief.includes("focus-for-documentWriter"));
assert(sim.calls.get("r1-document-writer").brief.includes("禁止创建、更新或上传"));
checkDesktop({
  goal: "阅读飞书文档并解释结论",
  readOnly: true,
  replies: { "entry-triage": "READ", "quick-read": "已解释" },
});
checkDesktop({ goal: "只改本地 README，别写飞书", replies: { "entry-triage": "FULL" } });
assert(!sim.calls.has("r1-document-writer"));
checkDesktop({ goal: "更改本地配置", replies: docReply });
assert(!sim.calls.has("r1-document-writer"));
checkDesktop({
  goal: docGoal,
  failRound: true,
  expectedRounds: 2,
  replies: { ...docReply, "r2-document-writer": published },
});
assert(!sim.calls.has("r1-document-writer") && sim.calls.has("r2-document-writer"));
checkDesktop({
  goal: docGoal,
  nativeGoal: true,
  approvePlan: true,
  answers: ["继续"],
  replies: docReply,
});
assert(sim.calls.get("r1-document-writer").brief.includes(docGoal));
assert(!sim.calls.get("r1-document-writer").brief.startsWith("/goal"));
checkDesktop({
  goal: "完成本地测试",
  inject: true,
  note: docGoal,
  expectedRounds: 2,
  replies: {
    "p2-triage": "DOC_WRITE",
    "r2-document-writer": published,
  },
});
assert(!sim.calls.has("r1-update-1-sync") && sim.calls.has("r2-document-writer"));
checkDesktop({
  goal: docGoal,
  inject: true,
  note: "取消飞书写入，只在这里回答",
  expectedRounds: 2,
  replies: { ...docReply, "p2-triage": "FULL" },
});
assert(![...sim.calls.keys()].some((k) => k.endsWith("-document-writer")));
for (const bad of [
  "",
  "PASS",
  "BLOCKED",
  "已写入\nVERIFIED https://example.org/docx/fake",
  "已写入\nVERIFIED https://x.feishu.cn.evil.org/docx/test",
]) {
  assert.throws(
    () => checkDesktop({ goal: docGoal, replies: { ...docReply, "r1-document-writer": bad } }),
    /Stopped/,
  );
  assert.equal([...sim.calls.keys()].filter((k) => k.endsWith("-document-writer")).length, 1);
}
sim = { data: new Map(), steps: [], orders: [], legacy: true };
assert.equal(
  versions
    .get(5)
    .run({ project: process.cwd(), goal: docGoal, acceptance: "test" }, { id: "existing" })
    .run().rounds,
  1,
);
assert(!sim.steps.includes("entry-triage") && !sim.steps.includes("r1-document-writer"));
console.log(
  "Packaged desktop, full-access role launches, Feishu routing, cancellation and v5/v6 replay passed.",
);

// One pair of independent opinions, one decision. Legacy limits must not restart the review.
const execute = {
  decision: "EXECUTE",
  rationale: "Adopt A; B's caveat is covered by the fixture.",
  plan: "Update parser and test empty inputs.",
};
const complete = { verified: true, summary: "Parser updated. 7 tests passed." };
const triage = (route, answer = "") => ({
  route,
  answer,
  reason: "Selected by the lead based on the task.",
});
const leadReview = ({ replies = {}, ...options } = {}) =>
  checkDesktop({
    lead: true,
    packaged: true,
    maxRounds: 5,
    ...options,
    replies: {
      "entry-triage": triage("FULL"),
      "p2-lead": execute,
      "r2-work": "New result",
      "r2-report": complete,
      "p1-plan-A": "Prefer A\nUI=NO",
      "p1-plan-B": "Oppose A because of empty inputs\nUI=NO",
      "p1-lead": execute,
      "r1-work": "Patched parser, 7 tests passed.",
      "r1-report": complete,
      ...replies,
    },
  });
const once = () => {
  assert.equal([...sim.calls.keys()].filter((k) => k.endsWith("-plan-A")).length, 1);
  assert.equal([...sim.calls.keys()].filter((k) => k.endsWith("-plan-B")).length, 1);
  assert(![...sim.calls.keys()].some((k) => /reads-|sign-|review-[AB]|^p[2-9]|^r[2-9]/.test(k)));
  assert(sim.orders.length <= 1);
};
const single = leadReview();
assert.equal(single.result, "accepted");
assert.equal(single.rounds, 1);
assert(single.summary.includes(complete.summary));
assert(single.summary.includes(execute.rationale));
assert(single.summary.includes(execute.plan));
assert.equal(sim.orders.length, 1);
assert.deepEqual(
  [...sim.calls.keys()],
  ["entry-triage", "p1-plan-A", "p1-plan-B", "p1-lead", "r1-work", "r1-report"],
);
assert(sim.calls.get("p1-lead").brief.includes("Prefer A"));
assert(sim.calls.get("p1-lead").brief.includes("Oppose A"));
assert(!sim.calls.get("p1-plan-B").brief.includes("Prefer A"));
assert.equal(sim.calls.get("p1-lead").model.model, "model-coordinator");
assert.equal(sim.calls.get("r1-report").thread.threadId, "p1-lead");
assert(sim.calls.get("r1-report").brief.includes("Patched parser"));
assert.equal(sim.audit.get("p1-plan-verdict").instructions, sim.orders[0]);
assert(sim.orders[0].includes(execute.plan));
assert(!sim.orders[0].includes("Oppose A"));
once();
assert.throws(
  () =>
    leadReview({
      replies: {
        "p1-lead": { ...execute, decision: "BLOCKED", rationale: "Missing acceptance criteria" },
      },
    }),
  /Missing acceptance criteria/,
);
assert(!sim.calls.has("r1-work"));
once();
const planOnly = leadReview({ replies: { "p1-lead": { ...execute, decision: "PLAN_ONLY" } } });
assert.equal(planOnly.result, "plan-only");
assert.equal(sim.orders.length, 0);
once();
for (const k of ["p1-plan-A", "p1-plan-B", "r1-work"]) {
  assert.throws(() => leadReview({ replies: { [k]: "  " } }), /Stopped/);
  once();
  assert(!sim.calls.has("r1-document-writer"));
}
assert.throws(
  () =>
    leadReview({
      replies: { "r1-report": { verified: false, summary: "The empty input test failed." } },
    }),
  /empty input test failed/,
);
once();
assert.equal(sim.audit.get("r1-verdict").passed, false);
assert.throws(() => leadReview({ qa: true, fail: true }), /独立验证/);
once();
assert.throws(() => leadReview({ approvePlan: true, answers: ["停止"] }), /Stopped/);
assert.equal(sim.orders.length, 0);
const leadModes = {
  coordinator: "approval-required",
  plannerA: "auto",
  plannerB: "auto-accept-edits",
  worker: "full-access",
  documentWriter: "approval-required",
  qa: "auto",
  designer: "approval-required",
};
const modeCheck = leadReview({
  goal: docGoal,
  qa: true,
  ui: "always",
  customWriter: true,
  modes: leadModes,
  expectedModes: {
    "entry-triage": "approval-required",
    "p1-plan-A": "auto",
    "p1-plan-B": "auto-accept-edits",
    "p1-lead": "approval-required",
    "r1-document-writer": "approval-required",
    "r1-qa": "auto",
    "p1-ui": "approval-required",
  },
  replies: { ...docReply, "entry-triage": triage("DOC_WRITE") },
});
assert(modeCheck.summary.includes(link));
assert(sim.steps.indexOf("r1-verdict") < sim.steps.indexOf("r1-document-writer"));
assert(sim.calls.get("p1-lead").brief.includes("设计建议"));
once();
assert.throws(() => leadReview({ modes: { plannerA: "invalid" } }), /permission/i);
assert.throws(
  () =>
    leadReview({
      goal: docGoal,
      replies: {
        ...docReply,
        "entry-triage": triage("DOC_WRITE"),
        "r1-report": { verified: false, summary: "No evidence" },
      },
    }),
  /No evidence/,
);
assert(!sim.calls.has("r1-document-writer"));
once();
const question = triage("ANSWER", "主审汇总意见并定案。");
const quick = leadReview({ goal: "主审是什么？", replies: { "entry-triage": question } });
assert.equal(quick.result, "answered");
assert.equal(quick.summary, question.answer);
assert.deepEqual([...sim.calls.keys()], ["entry-triage"]);
assert.equal(sim.audit.get("entry-route"), "ANSWER");
assert.equal(sim.data.has("dual-review/local/open"), false);
assert.throws(() => leadReview({ replies: { "entry-triage": triage("ANSWER") } }), /Stopped/);
assert.equal(sim.orders.length, 0);
const simple = leadReview({
  goal: "改一下说明里的错别字",
  replies: { "entry-triage": triage("WORKER") },
});
assert.equal(simple.result, "worker-result");
assert(simple.summary.includes("Patched parser"));
assert.deepEqual([...sim.calls.keys()], ["entry-triage", "r1-work"]);
assert(sim.orders[0].includes("错别字"));
assert.deepEqual(sim.audit.get("entry-decision").targets, ["r1-work"]);
assert.throws(
  () => leadReview({ goal: "停止", replies: { "entry-triage": triage("STOP") } }),
  /Stopped/,
);
assert.equal(sim.orders.length, 0);
leadReview({
  version: 10,
  approvePlan: true,
  answers: ["继续"],
  replies: { "entry-triage": triage("WORKER") },
});
once();
assert(sim.calls.get("entry-triage").brief.includes("1200"));
const lookup = "梳理一下当前项目做过的优化和每一项收益，说明依据。";
const asked = leadReview({
  goal: lookup,
  approvePlan: true,
  replies: { "entry-triage": triage("ANSWER", "请提供材料。") },
});
assert.equal(asked.result, "worker-result");
assert.deepEqual([...sim.calls.keys()], ["entry-triage", "r1-work"]);
assert(sim.orders[0].includes("只读") && sim.orders[0].includes(lookup));
assert.equal(sim.audit.get("entry-decision").route, "WORKER");
assert(!sim.steps.some((s) => s.includes("-approve")));
for (const { brief } of sim.calls.values()) {
  assert(!/MCP|CLI|1200|1800|"requirements":|"message":/.test(brief));
  assert.equal(brief.split(lookup).length, 2);
}
leadReview({ approvePlan: true, goal: "主审如何分工？", replies: { "entry-triage": question } });
assert.deepEqual([...sim.calls.keys()], ["entry-triage"]);
leadReview({
  approvePlan: true,
  goal: "列出这周的改动",
  replies: { "entry-triage": triage("READ") },
});
assert(sim.orders[0].includes("只读"));
assert(!sim.steps.some((s) => s.includes("-approve")));
leadReview({ approvePlan: true, answers: ["继续"], replies: { "entry-triage": triage("WORKER") } });
assert.deepEqual([...sim.calls.keys()], ["entry-triage", "r1-work"]);
assert(
  sim.steps.includes("p1-approve") &&
    sim.steps.indexOf("p1-approve") < sim.steps.indexOf("r1-work"),
);
assert.throws(
  () =>
    leadReview({
      approvePlan: true,
      answers: ["停止"],
      replies: { "entry-triage": triage("WORKER") },
    }),
  /Stopped/,
);
assert.equal(sim.orders.length, 0);
leadReview({ goal: "部署到线上", replies: { "entry-triage": triage("WORKER") } });
once();
leadReview({ approvePlan: true, answers: ["继续"], nativeGoal: true });
assert(sim.orders[0].startsWith("/goal "));
assert(sim.steps.indexOf("p1-approve") < sim.steps.indexOf("r1-work"));
once();
assert.throws(
  () =>
    leadReview({
      nativeGoal: true,
      replies: { "p1-lead": { ...execute, plan: "x".repeat(4050) } },
    }),
  /4000/,
);
assert.equal(sim.orders.length, 0);
const small = triage("WORKER");
const status = triage("ANSWER", "当前阶段已结束，下一步将核对证据。");
const full = triage("FULL");
for (const at of ["p1-plan-A", "p1-lead", "r1-work", "r1-qa", "r1-report"]) {
  leadReview({
    qa: true,
    inject: true,
    injectAt: at,
    note: "进度如何？",
    replies: { "r1-update-1-triage": status },
  });
  once();
  assert(!sim.orders[0].includes("进度如何"));
  assert.equal(sim.audit.get("r1-update-1-decision").answer, status.answer);
  assert.equal(sim.data.has("dual-review/local/open"), false);
  assert(!sim.calls.has("r1-update-1-sync"));
}
leadReview({
  inject: true,
  injectAt: "p1-plan-B",
  note: "请优先检查空输入",
  replies: { "r1-update-1-triage": small },
});
assert(sim.orders[0].includes("请优先检查空输入"));
once();
leadReview({
  inject: true,
  note: "最终只列三条",
  replies: { "r1-update-1-triage": small, "r1-update-1-sync": "简报已整理\nSYNCED" },
});
assert.equal(sim.calls.get("r1-update-1-sync").thread.threadId, "r1-work");
assert(sim.calls.get("r1-report").brief.includes("简报已整理"));
once();
const light = leadReview({
  messages: [
    { at: "r1-work", text: "现在进度如何？" },
    { at: "r1-work", text: "把错别字一起改了" },
    { at: "r1-update-2-sync", text: "为什么？" },
  ],
  replies: {
    "entry-triage": small,
    "r1-update-1-triage": status,
    "r1-update-2-triage": small,
    "r1-update-2-sync": "修正错别字\nSYNCED",
    "r1-update-3-triage": question,
  },
});
assert.equal(light.result, "worker-result");
assert(light.summary.includes("修正错别字"));
assert(!sim.calls.has("p1-plan-A"));
assert.equal(sim.calls.get("r1-update-2-sync").thread.threadId, "r1-work");
assert.equal([...sim.calls.keys()].filter((k) => k.endsWith("-triage")).length, 4);
assert.equal(sim.data.has("dual-review/local/open"), false);
leadReview({
  qa: true,
  inject: true,
  injectAt: "r1-report",
  note: "补上测试命令",
  replies: {
    "r1-update-1-triage": small,
    "r1-update-1-sync": "列出命令\nSYNCED",
    "r1-recheck-1-report": complete,
  },
});
assert(sim.calls.has("r1-recheck-1-qa"));
assert(sim.calls.get("r1-recheck-1-report").brief.includes("列出命令"));
once();
for (const at of ["p1-plan-A", "p1-lead", "r1-work", "r1-report"]) {
  const changed = leadReview({
    inject: true,
    injectAt: at,
    note: "新增移动端验收",
    replies: { "r1-update-1-triage": full },
  });
  assert.equal(changed.result, "accepted");
  assert.equal([...sim.calls.keys()].filter((k) => k.endsWith("-plan-A")).length, 2);
  assert.equal([...sim.calls.keys()].filter((k) => k.endsWith("-plan-B")).length, 2);
  assert.equal(sim.orders.length, at.startsWith("p") ? 1 : 2);
  assert(sim.orders.at(-1).includes("新增移动端验收"));
  assert(!sim.audit.has("r1-verdict"));
  assert(sim.audit.get("r2-verdict").passed);
}
leadReview({
  inject: true,
  note: "新增移动端验收",
  replies: { "entry-triage": small, "r1-update-1-triage": full },
});
assert(!sim.calls.has("p1-plan-A") && sim.calls.has("p2-plan-A"));
assert.equal(sim.audit.get("r1-update-1-route"), "FULL");
leadReview({
  approvePlan: true,
  answers: ["调整", "继续"],
  replies: { "r1-update-1-triage": full },
});
assert(!sim.calls.has("r1-work") && sim.steps.includes("p2-approve"));
assert(sim.orders[0].includes("New request"));
assert.throws(
  () =>
    leadReview({ inject: true, note: "停止", replies: { "r1-update-1-triage": triage("STOP") } }),
  /Stopped/,
);
assert(!sim.calls.has("r1-report"));
assert.throws(
  () =>
    leadReview({
      inject: true,
      note: "再看一下",
      replies: { "r1-update-1-triage": small, "r1-update-1-sync": "REPLAN" },
    }),
  /Stopped/,
);
once();
leadReview({
  goal: docGoal,
  inject: true,
  injectAt: "r1-report",
  note: "取消飞书写入，只在此回复",
  replies: { "entry-triage": triage("DOC_WRITE"), "r1-update-1-triage": full },
});
assert(![...sim.calls.keys()].some((k) => k.endsWith("-document-writer")));
leadReview({
  goal: docGoal,
  inject: true,
  note: "进度？",
  replies: {
    "entry-triage": triage("DOC_WRITE"),
    "r1-update-1-triage": status,
    "r1-document-writer": published,
  },
});
assert.equal([...sim.calls.keys()].filter((k) => k.endsWith("-document-writer")).length, 1);
assert.throws(
  () => leadReview({ goal: "仅整理项目", replies: { "entry-triage": triage("DOC_WRITE") } }),
  /Stopped/,
);
// A cancellation or multiple late edits supersede stale deliverables even if the
// model tries to treat the cancellation as a minor formatting change.
leadReview({
  goal: docGoal,
  inject: true,
  note: "只需要本地回复，别上传",
  replies: { "entry-triage": triage("DOC_WRITE"), "r1-update-1-triage": small },
});
assert(![...sim.calls.keys()].some((k) => k.endsWith("-document-writer")));
leadReview({
  messages: [
    { at: "r1-work", text: "增加移动端验收" },
    { at: "r1-work", text: "也覆盖横屏" },
    { at: "r1-work", text: "最终只列三条" },
  ],
  replies: { "r1-update-1-triage": full, "r1-update-2-triage": full, "r1-update-3-triage": small },
});
assert.equal(sim.orders.length, 2);
assert(sim.orders[1].includes("横屏") && sim.orders[1].includes("三条"));
assert.equal(sim.audit.get("r1-update-3-decision").targets[0], "r2-work");
assert(!sim.calls.has("r1-update-3-sync") && !sim.calls.has("p3-plan-A"));
leadReview({ goal: "请双审该方案", replies: { "entry-triage": small } });
once();
leadReview({ goal: "请问双审到哪一步了？", replies: { "entry-triage": question } });
assert.equal(sim.orders.length, 0);
leadReview({
  goal: "首问",
  inject: true,
  injectAt: "entry-triage",
  note: "再改一下错别字",
  replies: { "entry-triage": question, "r1-update-1-triage": small },
});
assert.deepEqual([...sim.calls.keys()], ["entry-triage", "r1-update-1-triage", "r1-work"]);
assert.equal(sim.calls.get("r1-update-1-triage").thread.threadId, "entry-triage");
assert(sim.orders[0].includes("再改一下错别字"));
const noReply = "Child task completed without an assistant result.";
for (const k of ["p1-plan-A", "p1-plan-B", "p1-ui", "r1-work"]) {
  assert.throws(() => leadReview({ ui: "always", replies: { [k]: noReply } }), /Stopped/);
  assert(!sim.calls.has("r1-report"));
  assert.equal(sim.orders.length, k === "r1-work" ? 1 : 0);
}
assert.throws(
  () =>
    leadReview({
      replies: {
        "entry-triage": small,
        "r1-work": "Requested model A; the provider reported running B.\n\n" + noReply,
      },
    }),
  /Stopped/,
);
assert.throws(() => leadReview({ replies: { "p1-plan-A": "UI=YES" } }), /Stopped/);
assert.equal(sim.orders.length, 0);
const queuedUpdates = (last, route) =>
  leadReview({
    messages: [
      { at: "r1-work", text: "先附上测试命令" },
      { at: "r1-work", text: "再补一行说明" },
      { at: "r1-update-1-sync", text: last },
    ],
    replies: {
      "entry-triage": small,
      "r1-update-1-triage": small,
      "r1-update-2-triage": small,
      "r1-update-3-triage": route,
      "r1-update-1-sync": "命令已附上\nSYNCED",
      "r1-update-2-sync": "说明已补全\nSYNCED",
      "r1-update-3-sync": "已更新\nSYNCED",
    },
  });
assert.throws(() => queuedUpdates("停止整个任务", triage("STOP")), /Stopped/);
assert(!sim.calls.has("r1-update-2-sync"));
queuedUpdates("增加移动端验收", full);
assert(!sim.calls.has("r1-update-2-sync") && sim.calls.has("p2-plan-A"));
assert(sim.orders[1].includes("再补一行说明"));
queuedUpdates("进度如何？", status);
assert(sim.steps.indexOf("r1-update-3-triage") < sim.steps.indexOf("r1-update-2-sync"));
assert(sim.calls.has("r1-update-2-sync") && !sim.calls.has("r1-update-3-sync"));
queuedUpdates("最后附日志", small);
assert.deepEqual(
  [...sim.calls.keys()].filter((k) => k.endsWith("-sync")),
  ["r1-update-1-sync", "r1-update-2-sync", "r1-update-3-sync"],
);
assert.equal(sim.data.has("dual-review/local/open"), false);
const previous = {
  runId: "original-review",
  context: "上轮结论为 12%，依据是同一设备的测试。曾要求写飞书。",
};
leadReview({
  goal: "这个数据的依据是什么？",
  previous,
  preset: "review-choice",
  approvePlan: true,
  replies: { "entry-triage": question },
});
assert.deepEqual([...sim.calls.keys()], ["entry-triage"]);
assert.equal(sim.audit.get("review-context").previous.runId, previous.runId);
assert.equal(sim.audit.get("review-context").preset, "review-choice");
assert.equal(sim.audit.get("review-context").approvePlan, true);
assert(sim.calls.get("entry-triage").brief.includes(previous.context));
assert(!sim.audit.get("entry-decision").text.includes(previous.context));
leadReview({ goal: "再核对一下这个数据", previous, replies: { "entry-triage": triage("READ") } });
assert(sim.orders[0].includes(previous.context));
assert(!sim.calls.has("p1-plan-A"));
leadReview({ previous });
assert(sim.calls.get("p1-lead").brief.includes(previous.context));
assert(!sim.calls.has("r1-document-writer"));
assert.throws(
  () => leadReview({ previous, replies: { "entry-triage": triage("DOC_WRITE") } }),
  /未委派/,
);
for (const invalid of [
  { ...previous, runId: "../run" },
  { ...previous, context: "a".repeat(12001) },
  { ...previous, context: "" },
]) {
  assert.throws(() => leadReview({ previous: invalid }), /continuation/);
}
assert.equal(current.options.version, 12);
assert(!versions.get(11).options.triggers);
leadReview({ version: 11, replies: { "entry-triage": question } });
assert.equal(sim.subject, undefined);
const chatThreadId = "project-chat-1";
const chatContext = "先前项目聊天里的测试数据。曾有一次写飞书的指令。";
leadReview({
  chatThreadId,
  chatContext,
  goal: "帮我看这个测试的数据",
  replies: { "entry-triage": triage("READ") },
});
assert.deepEqual(sim.subject, { threadId: chatThreadId });
assert.deepEqual([...sim.calls.keys()], ["entry-triage", "r1-work"]);
assert(sim.orders[0].includes(chatContext));
assert(!sim.audit.get("entry-decision").text.includes(chatContext));
assert.equal(sim.audit.get("review-context").chatThreadId, chatThreadId);
leadReview({ chatThreadId, chatContext, previous, goal: "再检查整个设计" });
assert(sim.calls.get("p1-lead").brief.includes(chatContext));
assert(sim.calls.get("p1-lead").brief.includes(previous.context));
once();
leadReview({
  chatThreadId,
  chatContext,
  goal: "说说你刚才的结论",
  replies: { "entry-triage": question },
});
assert.deepEqual([...sim.calls.keys()], ["entry-triage"]);
assert.throws(() => leadReview({ chatThreadId: "../bad" }), /Invalid conversation/);
assert.throws(() => leadReview({ chatContext: "orphan" }), /Invalid conversation/);
assert.throws(
  () => leadReview({ chatThreadId, chatContext: "x".repeat(6001) }),
  /Invalid conversation/,
);
console.log("Conversation binding, single-worker lookup, question and one-pass routing passed.");
assert(!versions.get(10).options.triggers);
assert(!versions.get(7).options.triggers);
console.log(
  "Lead routing on entry and at all checkpoints, one review per revision, independent modes and evidence gates passed.",
);
