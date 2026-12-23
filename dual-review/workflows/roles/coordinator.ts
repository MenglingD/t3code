// Import in a T3 workflow and use as the model for new Coordinator threads.
export const coordinatorModel = {
  instanceId: "codex",
  model: "gpt-6.2-sol",
  options: [{ id: "reasoningEffort", value: "xhigh" }],
};
