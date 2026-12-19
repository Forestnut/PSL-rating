import { create } from "zustand";
import type { ProfileRow, ProfileUpdateInput } from "./auth";

export const COACH_PROFILE_STORAGE_KEY = "facelab.coach-profile.v1";
export const MAX_COACH_GOALS = 12;

export type CoachExperienceLevel = "beginner" | "intermediate" | "advanced";

export interface CoachProfile {
  version: 1;
  locale: "en" | "pl";
  displayName: string | null;
  goals: string[];
  experienceLevel: CoachExperienceLevel;
  focusAreas: string[];
  ageConfirmed18Plus: boolean;
  onboardingCompleted: boolean;
  updatedAt: string | null;
}

export const DEFAULT_COACH_PROFILE: CoachProfile = {
  version: 1,
  locale: "en",
  displayName: null,
  goals: [],
  experienceLevel: "beginner",
  focusAreas: [],
  ageConfirmed18Plus: false,
  onboardingCompleted: false,
  updatedAt: null,
};

function sanitizeStringList(raw: unknown, max: number): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= max) break;
  }
  return out;
}

function normalizeDisplayName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 60);
}

function normalizeLocale(raw: unknown): "en" | "pl" {
  return raw === "pl" ? "pl" : "en";
}

function normalizeExperience(raw: unknown): CoachExperienceLevel {
  if (raw === "intermediate" || raw === "advanced") return raw;
  return "beginner";
}

export function normalizeCoachProfile(raw: unknown): CoachProfile {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_COACH_PROFILE };
  const input = raw as Partial<CoachProfile>;
  return {
    version: 1,
    locale: normalizeLocale(input.locale),
    displayName: normalizeDisplayName(input.displayName),
    goals: sanitizeStringList(input.goals, MAX_COACH_GOALS),
    experienceLevel: normalizeExperience(input.experienceLevel),
    focusAreas: sanitizeStringList(input.focusAreas, MAX_COACH_GOALS),
    ageConfirmed18Plus: Boolean(input.ageConfirmed18Plus),
    onboardingCompleted: Boolean(input.onboardingCompleted),
    updatedAt: typeof input.updatedAt === "string" ? input.updatedAt : null,
  };
}

export function readCoachProfile(): CoachProfile {
  try {
    if (typeof localStorage === "undefined") return { ...DEFAULT_COACH_PROFILE };
    const raw = localStorage.getItem(COACH_PROFILE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_COACH_PROFILE };
    return normalizeCoachProfile(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_COACH_PROFILE };
  }
}

export function writeCoachProfile(profile: CoachProfile): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(COACH_PROFILE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

/** Projects local coach preferences into the safe, writable `public.profiles` fields. */
export function toCloudProfilePatch(profile: CoachProfile): ProfileUpdateInput {
  return {
    locale: profile.locale,
    display_name: profile.displayName,
    goals: profile.goals.slice(0, MAX_COACH_GOALS),
    age_confirmed_18_plus: profile.ageConfirmed18Plus,
    onboarding_completed: profile.onboardingCompleted,
  };
}

interface CoachProfileState {
  profile: CoachProfile;
  hydrated: boolean;
  hydrate: () => void;
  update: (patch: Partial<Omit<CoachProfile, "version" | "updatedAt">>) => CoachProfile;
  toggleGoal: (goal: string) => CoachProfile;
  completeOnboarding: () => CoachProfile;
  mergeFromCloud: (
    cloudProfile: Pick<
      ProfileRow,
      "locale" | "display_name" | "goals" | "age_confirmed_18_plus" | "onboarding_completed"
    >,
  ) => CoachProfile;
  reset: () => void;
}

export const useCoachProfileStore = create<CoachProfileState>((set, get) => ({
  profile: { ...DEFAULT_COACH_PROFILE },
  hydrated: false,

  hydrate: () => {
    if (get().hydrated) return;
    set({ profile: readCoachProfile(), hydrated: true });
  },

  update: (patch) => {
    const next = normalizeCoachProfile({
      ...get().profile,
      ...patch,
      updatedAt: new Date().toISOString(),
    });
    writeCoachProfile(next);
    set({ profile: next, hydrated: true });
    return next;
  },

  toggleGoal: (goal) => {
    const trimmed = goal.trim();
    if (!trimmed) return get().profile;
    const current = get().profile.goals;
    const exists = current.includes(trimmed);
    const goals = exists ? current.filter((g) => g !== trimmed) : [...current, trimmed].slice(0, MAX_COACH_GOALS);
    return get().update({ goals });
  },

  completeOnboarding: () => get().update({ onboardingCompleted: true }),

  mergeFromCloud: (cloudProfile) => {
    const current = get().profile;
    const next = normalizeCoachProfile({
      ...current,
      locale: cloudProfile.locale.startsWith("pl") ? "pl" : "en",
      displayName: cloudProfile.display_name ?? current.displayName,
      goals: cloudProfile.goals.length > 0 ? cloudProfile.goals : current.goals,
      ageConfirmed18Plus: current.ageConfirmed18Plus || cloudProfile.age_confirmed_18_plus,
      onboardingCompleted: current.onboardingCompleted || cloudProfile.onboarding_completed,
      updatedAt: new Date().toISOString(),
    });
    writeCoachProfile(next);
    set({ profile: next, hydrated: true });
    return next;
  },

  reset: () => {
    const next = { ...DEFAULT_COACH_PROFILE };
    writeCoachProfile(next);
    set({ profile: next, hydrated: true });
  },
}));

export const useCoachProfile = () => useCoachProfileStore((s) => s.profile);
