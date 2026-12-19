import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_COACH_PROFILE,
  MAX_COACH_GOALS,
  normalizeCoachProfile,
  toCloudProfilePatch,
  useCoachProfileStore,
} from "../src/store/coachProfile";

describe("useCoachProfileStore", () => {
  afterEach(() => {
    useCoachProfileStore.getState().reset();
  });

  it("normalizes invalid input safely and enforces goal cap", () => {
    const normalized = normalizeCoachProfile({
      locale: "fr",
      displayName: `  ${"A".repeat(80)}  `,
      goals: ["skincare", "skincare", "", 123, ...Array.from({ length: 20 }, (_, i) => `g${i}`)],
      experienceLevel: "expert",
      focusAreas: ["jawline", "jawline"],
      ageConfirmed18Plus: 1,
      onboardingCompleted: true,
    });

    expect(normalized.locale).toBe("en");
    expect(normalized.displayName).toHaveLength(60);
    expect(normalized.goals).toHaveLength(MAX_COACH_GOALS);
    expect(normalized.goals[0]).toBe("skincare");
    expect(normalized.experienceLevel).toBe("beginner");
    expect(normalized.focusAreas).toEqual(["jawline"]);
    expect(normalized.ageConfirmed18Plus).toBe(true);
    expect(normalized.onboardingCompleted).toBe(true);
  });

  it("supports toggling goals, completing onboarding, and resetting", () => {
    const store = useCoachProfileStore.getState();
    store.toggleGoal("skincare");
    store.toggleGoal("posture");
    expect(useCoachProfileStore.getState().profile.goals).toEqual(["skincare", "posture"]);

    store.toggleGoal("skincare");
    expect(useCoachProfileStore.getState().profile.goals).toEqual(["posture"]);

    store.completeOnboarding();
    expect(useCoachProfileStore.getState().profile.onboardingCompleted).toBe(true);
    expect(useCoachProfileStore.getState().profile.updatedAt).not.toBeNull();

    store.reset();
    expect(useCoachProfileStore.getState().profile).toEqual(DEFAULT_COACH_PROFILE);
  });

  it("projects local preferences safely into public.profiles writable fields", () => {
    const profile = normalizeCoachProfile({
      locale: "pl",
      displayName: "Kuba",
      goals: ["grooming", "fitness"],
      ageConfirmed18Plus: true,
      onboardingCompleted: true,
    });
    expect(toCloudProfilePatch(profile)).toEqual({
      locale: "pl",
      display_name: "Kuba",
      goals: ["grooming", "fitness"],
      age_confirmed_18_plus: true,
      onboarding_completed: true,
    });
  });

  it("merges cloud profile fields without losing existing local selections", () => {
    useCoachProfileStore.getState().update({
      locale: "en",
      displayName: null,
      goals: ["skincare"],
      experienceLevel: "intermediate",
      ageConfirmed18Plus: false,
      onboardingCompleted: false,
    });

    useCoachProfileStore.getState().mergeFromCloud({
      locale: "pl-PL",
      display_name: "Kuba",
      goals: [],
      age_confirmed_18_plus: true,
      onboarding_completed: true,
    });

    const merged = useCoachProfileStore.getState().profile;
    expect(merged.locale).toBe("pl");
    expect(merged.displayName).toBe("Kuba");
    expect(merged.goals).toEqual(["skincare"]);
    expect(merged.experienceLevel).toBe("intermediate");
    expect(merged.ageConfirmed18Plus).toBe(true);
    expect(merged.onboardingCompleted).toBe(true);
  });
});
