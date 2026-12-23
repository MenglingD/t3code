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

      if (k.endsWith("-work")) {
        sim.orders.push(o.brief);
        assert(o.thread || o.runtimeMode === "auto-accept-edits");
      }
      if (k.endsWith("-qa")) assert.equal(o.runtimeMode, "approval-required");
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
const wf = runtime.default;
function run(settings = {}, input = {}) {
  sim = { data: new Map(), steps: [], orders: [], ...settings };
  return wf
    .run({ project: process.cwd(), goal: "test", acceptance: "test", ...input }, { id: "local" })
    .run();
}
assert.equal(wf.options.version, 5);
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
      },
    ]),
  );
  const body = {
    project: process.cwd(),
    goal: "test",
    acceptance: "test",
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
  const key = wf.options.triggers[0].key;
  assert.equal(key(request), key(request));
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
  const result = wf.run(request, { id: "local" }).run();
  if (flags.readOnly) {
    assert.equal(result.result, "read-only");
    assert.deepEqual([...sim.calls.keys()], ["entry-triage", "quick-read"]);
    assert.equal(sim.calls.get("quick-read").runtimeMode, "approval-required");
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
    assert.equal(
      sim.calls.get(step).runtimeMode,
      role === "worker" ? "auto-accept-edits" : "approval-required",
    );
  }
  assert.equal(modelOf(evidencePrefix("r1") + "-qa"), qa ? "model-qa" : undefined);
  const hasUI = ui === "always" || (ui === "auto" && voteA === "YES" && voteB === "YES");
  assert.equal(modelOf("p1-ui"), hasUI ? "model-designer" : undefined);
  if (hasUI) {
    assert.equal(sim.calls.get("p1-ui").runtimeMode, "approval-required");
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
  sim = { data: new Map(), steps: [], orders: [], fix: true };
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
sim = { data: new Map(), steps: [], orders: [], fix: true };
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
