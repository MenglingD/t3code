import { describe, expect, it } from "vite-plus/test";
import {
  defaultProfile,
  duplicateReviewModels,
  reviewAssignments,
  reviewTask,
} from "./dualReviewRoles";

describe("desktop workflow assignments", () => {
  it("keeps disabled roles out of the request and uses the current planning pair for review", () => {
    const { roles } = defaultProfile;
    const profile = {
      ...defaultProfile,
      roles: {
        ...roles,
        plannerA: { ...roles.worker, instruction: "Check migrations" },
        reviewerB: { ...roles.reviewerA, instruction: "Only for a separate review" },
        qa: { ...roles.qa, instruction: "Only for independent verification" },
      },
    };
    const compact = reviewAssignments({ ...profile, ui: "never" });
    expect(compact.reviewerA).toEqual(profile.roles.plannerA);
    expect(compact.reviewerB).toEqual(profile.roles.plannerB);
    expect(compact).not.toHaveProperty("qa");
    expect(compact).not.toHaveProperty("designer");
    expect(duplicateReviewModels(profile)).toBe(false);
    expect(duplicateReviewModels({ ...profile, separateReviews: true })).toBe(true);
    const expanded = reviewAssignments({ ...profile, verify: true, separateReviews: true });
    expect(expanded.reviewerB).toEqual(profile.roles.reviewerB);
    expect(expanded.qa).toEqual(profile.roles.qa);
    expect(expanded.designer).toEqual(profile.roles.designer);
    expect(compact.reviewerA).toEqual(profile.roles.plannerA);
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
