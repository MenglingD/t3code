import {
  ModelSelection,
  ProviderInstanceId,
  RuntimeMode,
  parseGoalCommand,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { randomUUID } from "~/lib/utils";
import { useLocalStorage } from "../../hooks/useLocalStorage";

const Role = Schema.Struct({
  selection: ModelSelection,
  instruction: Schema.String,
  runtimeMode: RuntimeMode.pipe(Schema.withDecodingDefault(Effect.succeed("full-access" as const))),
});
const documentWriter = {
  selection: createModelSelection(ProviderInstanceId.make("codex"), "gpt-6.3-astra", [
    { id: "reasoningEffort", value: "max" },
  ]),
  instruction: "",
  runtimeMode: "full-access" as const,
};
const Roles = Schema.Struct({
  coordinator: Role,
  plannerA: Role,
  plannerB: Role,
  worker: Role,
  documentWriter: Role.pipe(Schema.withDecodingDefault(Effect.succeed(documentWriter))),
  qa: Role,
  designer: Role,
});
export type ReviewRoles = typeof Roles.Type;
export type RoleName = keyof ReviewRoles;
const defaultRole = (instance: string, model: string, option = "reasoningEffort") => ({
  selection: createModelSelection(ProviderInstanceId.make(instance), model, [
    { id: option, value: "xhigh" },
  ]),
  instruction: "",
  runtimeMode: "full-access" as const,
});
const sol = defaultRole("codex", "gpt-6.2-sol");
const astra = defaultRole("codex", "gpt-6.3-astra");
const neon = defaultRole("antigravity", "gemini-4-neon", "thought_level");

const defaultReviewRoles: ReviewRoles = {
  coordinator: sol,
  plannerA: astra,
  plannerB: neon,
  worker: sol,
  documentWriter,
  qa: sol,
  designer: neon,
};

// Decoding an old preset drops its round limit and second review pair.
export const Profile = Schema.Struct({
  roles: Roles,
  verify: Schema.Boolean,
  ui: Schema.Literals(["auto", "always", "never"]),
});
export type ReviewProfile = typeof Profile.Type;
export const defaultProfile: ReviewProfile = {
  roles: defaultReviewRoles,
  verify: false,
  ui: "auto",
};

const Preset = Schema.Struct({ id: Schema.String, name: Schema.String, profile: Profile });
const Presets = Schema.Array(Preset);
export type WorkflowPreset = typeof Preset.Type;
export const defaultPresetId = "dual-review";
export function useReviewProfiles() {
  const gt = useGT();
  const [primary, savePrimary] = useLocalStorage(
    "t3code:dual-review:desktop:roles:v1",
    defaultProfile,
    Profile,
  );
  const [extra, saveExtra] = useLocalStorage<readonly WorkflowPreset[], typeof Presets.Encoded>(
    "t3code:workflows:presets:v1",
    [],
    Presets,
  );
  const [selected, select] = useLocalStorage(
    "t3code:workflows:settings-selection",
    defaultPresetId,
    Schema.String,
  );
  const standard = { id: defaultPresetId, name: gt`Dual review`, profile: primary };
  const profiles = [standard, ...extra];
  const current = profiles.find((p) => p.id === selected) ?? standard;
  const save = (update: ReviewProfile | ((old: ReviewProfile) => ReviewProfile)) => {
    if (current.id === defaultPresetId) {
      savePrimary(update);
      return;
    }
    saveExtra((all) =>
      all.map((item) =>
        item.id === current.id
          ? { ...item, profile: typeof update === "function" ? update(item.profile) : update }
          : item,
      ),
    );
  };
  const duplicate = (name: string) => {
    const id = randomUUID();
    saveExtra((all) => [...all, { id, name, profile: current.profile }]);
    select(id);
  };
  const remove = () => {
    if (current.id === defaultPresetId) return;
    saveExtra((all) => all.filter((p) => p.id !== current.id));
    select(defaultPresetId);
  };
  return { current, profiles, select, save, duplicate, remove };
}

export function reviewAssignments(profile: ReviewProfile) {
  const { roles, verify, ui } = profile;
  return {
    coordinator: roles.coordinator,
    worker: roles.worker,
    documentWriter: roles.documentWriter,
    plannerA: roles.plannerA,
    plannerB: roles.plannerB,
    ...(verify ? { qa: roles.qa } : {}),
    ...(ui === "never" ? {} : { designer: roles.designer }),
  };
}
export function duplicateReviewModels(profile: ReviewProfile) {
  const roles = reviewAssignments(profile);
  return roles.plannerA.selection.model === roles.plannerB.selection.model;
}

// Keep lifecycle commands scoped to their original worker thread.
export function reviewTask(text: string) {
  const command = parseGoalCommand({ text });
  if (!command) return { goal: text.trim(), nativeGoal: false };
  return command.type === "set" ? { goal: command.objective, nativeGoal: true } : null;
}
