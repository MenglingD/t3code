import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import {
  defaultProfile,
  Profile,
  duplicateReviewModels,
  reviewAssignments,
  reviewTask,
} from "./dualReviewRoles";

const decodeProfile = Schema.decodeUnknownSync(Profile);

describe("desktop workflow assignments", () => {
  it("migrates earlier presets to one review and keeps role instructions and the Astra Max writer", () => {
    const { documentWriter, ...legacy } = defaultProfile.roles;
    const profile = decodeProfile({
      ...defaultProfile,
      maxRounds: 2,
      roles: { ...legacy, worker: { ...legacy.worker, instruction: "Preserve this" } },
    });
    expect(profile).not.toHaveProperty("maxRounds");
    expect(profile.roles.worker.instruction).toBe("Preserve this");
    expect(reviewAssignments(profile).documentWriter.selection).toMatchObject({
      instanceId: "codex",
      model: "gpt-6.3-astra",
      options: [{ id: "reasoningEffort", value: "max" }],
    });
    const customized = { ...documentWriter, instruction: "Write for developers" };
    expect(
      reviewAssignments({ ...profile, roles: { ...profile.roles, documentWriter: customized } })
        .documentWriter,
    ).toEqual(customized);
  });
  it("submits exactly one reviewer pair and preserves independent role permissions", () => {
    const { roles } = defaultProfile;
    const saved = decodeProfile({
      ...defaultProfile,
      maxRounds: 5,
      separateReviews: true,
      roles: {
        ...roles,
        coordinator: { selection: roles.coordinator.selection, instruction: "Decide" },
        plannerA: { ...roles.plannerA, runtimeMode: "auto" },
        plannerB: { ...roles.plannerB, runtimeMode: "approval-required" },
        reviewerA: roles.worker,
        reviewerB: roles.worker,
        documentWriter: { ...roles.documentWriter, runtimeMode: "auto-accept-edits" },
      },
    });
    const assigned = reviewAssignments({ ...saved, ui: "never" });
    expect(Object.keys(assigned).sort()).toEqual([
      "coordinator",
      "documentWriter",
      "plannerA",
      "plannerB",
      "worker",
    ]);
    expect(assigned.coordinator.runtimeMode).toBe("full-access");
    expect(assigned.plannerA.runtimeMode).toBe("auto");
    expect(assigned.plannerB.runtimeMode).toBe("approval-required");
    expect(assigned.documentWriter.runtimeMode).toBe("auto-accept-edits");
    expect(duplicateReviewModels(saved)).toBe(false);
    expect(
      duplicateReviewModels({
        ...saved,
        roles: { ...saved.roles, plannerB: saved.roles.plannerA },
      }),
    ).toBe(true);
    const expanded = reviewAssignments({ ...defaultProfile, verify: true });
    expect(expanded.qa).toBeDefined();
    expect(expanded.designer).toBeDefined();
    for (const role of Object.values(expanded)) expect(role.runtimeMode).toBe("full-access");
  });
});

describe("dual review commands", () => {
  it("keeps ordinary plans separate from native goals", () => {
    expect(reviewTask("  review /goal syntax ")).toEqual({
      goal: "review /goal syntax",
      nativeGoal: false,
    });
    expect(reviewTask(" /goal  build it\nthen test ")).toEqual({
      goal: "build it\nthen test",
      nativeGoal: true,
    });
  });
  it("never turns a goal control into a new assignment", () => {
    for (const text of ["/goal", "/goal edit", "/goal pause", "/goal resume", "/goal clear"])
      expect(reviewTask(text)).toBeNull();
  });
});
