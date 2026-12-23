import { useState } from "react";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { useGT } from "gt-react";
import { Link } from "@tanstack/react-router";
import {
  isReasoningSelect,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import {
  detectPastedSecrets,
  pastedSecretReferenceFiles,
} from "@t3tools/client-runtime/secret-request";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { usePrimarySettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { getProviderModelCapabilities } from "../../providerModels";
import {
  useEnvironmentProvidersIgnoringCheckedAt,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import {
  defaultProfile,
  reviewRoundLimits,
  defaultReviewRounds,
  duplicateReviewModels,
  useReviewProfiles,
  defaultPresetId,
  type RoleName,
  type ReviewRoles,
} from "../chat/dualReviewRoles";
import { isReviewDesktop } from "../chat/dualReviewDesktop";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import {
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";

export function WorkflowRolesSettings() {
  const gt = useGT();
  const id = usePrimaryEnvironmentId();
  const settings = usePrimarySettings();
  const providersByEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  const providers = (id && providersByEnvironment.get(id)) || EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const options = getCustomModelOptionsByInstance(settings, providers);

  const { profiles, current, save, select, duplicate, remove } = useReviewProfiles();
  const profile = current.profile;
  const [name, setName] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  const canDuplicate =
    !!name.trim() &&
    !profiles.some((p) => p.name.toLowerCase() === name.trim().toLowerCase()) &&
    !detectPastedSecrets(name) &&
    !pastedSecretReferenceFiles(name).length;
  const { roles, separateReviews, verify, ui } = profile;
  type Row = [RoleName, string, string];
  const primary: Row[] = [
    [
      "coordinator",
      gt`Coordinator`,
      gt`Routes questions, tasks and updates, merges proposals and summarizes reviews.`,
    ],
    [
      "plannerA",
      separateReviews ? gt`Planner A` : gt`Planner and reviewer A`,
      gt`Proposes a plan and checks requirements and scope.`,
    ],
    [
      "plannerB",
      separateReviews ? gt`Planner B` : gt`Planner and reviewer B`,
      gt`Challenges assumptions and checks edge cases and regressions.`,
    ],
    ["worker", gt`Worker`, gt`Implements the agreed plan and fixes rejected work. Can edit files.`],
  ];
  const uiModes = { auto: gt`Automatic`, always: gt`Always`, never: gt`Never` };
  if (!isReviewDesktop() || !id)
    return (
      <SettingsPageContainer>
        <p>{gt`Connect to the local desktop server to configure roles.`}</p>
      </SettingsPageContainer>
    );

  const roleRow = ([role, title, description]: [RoleName, string, string]) => {
    const { selection, instruction } = roles[role];
    const { instanceId, model } = selection;
    const entry = entries.find((candidate) => candidate.instanceId === instanceId);
    const available =
      entry?.enabled &&
      entry.isAvailable &&
      options.get(instanceId)?.some((item) => item.slug === model && !item.isUnavailable);
    const effort =
      entry &&
      getProviderModelCapabilities(entry.models, model, entry.driverKind).optionDescriptors?.find(
        isReasoningSelect,
      );
    const choices = effort ? selectableProviderOptionChoices(effort) : [];
    const selected = selection.options?.find((item) => item.id === effort?.id)?.value;
    const change = (patch: Partial<ReviewRoles[RoleName]>) =>
      save((current) => ({
        ...current,
        roles: { ...current.roles, [role]: { ...current.roles[role], ...patch } },
      }));
    return (
      <SettingsRow
        key={role}
        data-workflow-role={role}
        title={title}
        description={description}
        status={available ? null : gt`Model unavailable. Choose another model.`}
        control={
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5 sm:flex-nowrap">
            <ProviderModelPicker
              environmentId={id}
              activeInstanceId={instanceId}
              model={model}
              lockedProvider={null}
              instanceEntries={entries}
              modelOptionsByInstance={options}
              triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
              {...(available ? {} : { triggerLabel: model })}
              onInstanceModelChange={(instance, slug) =>
                change({ selection: pickModelSelection(selection, instance, slug) })
              }
            />
            {available && effort && choices.length > 0 && (
              <span className="flex w-40 shrink-0">
                {" "}
                <Select
                  value={typeof selected === "string" ? selected : ""}
                  onValueChange={(value) => {
                    if (value === null) return;
                    change({
                      selection: createModelSelection(
                        instanceId,
                        model,
                        value ? [{ id: effort.id, value }] : [],
                      ),
                    });
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Reasoning effort for ${{ title }}`}>
                    <SelectValue>
                      {(value: string | null) =>
                        choices.find((choice) => choice.id === value)?.label || value || gt`Default`
                      }
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    <SelectItem value="">{gt`Default`}</SelectItem>
                    {choices.map((choice) => (
                      <SelectItem value={choice.id} key={choice.id}>
                        {choice.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </span>
            )}
          </div>
        }
      >
        <details className="pb-2 text-xs text-muted-foreground">
          <summary className="w-fit cursor-pointer py-1.5 hover:text-foreground">
            {instruction.trim() ? gt`Edit additional instructions` : gt`Add role instructions`}
          </summary>
          <Textarea
            size="sm"
            rows={2}
            maxLength={1200}
            aria-label={gt`Instructions for ${{ title }}`}
            value={instruction}
            placeholder={gt`Optional focus for this role. Keep credentials out of instructions.`}
            onChange={(event) => {
              const next = event.currentTarget.value;
              if (detectPastedSecrets(next) || pastedSecretReferenceFiles(next).length > 0) {
                toastManager.add({
                  type: "error",
                  title: gt`Remove keys before saving instructions.`,
                });
                return;
              }
              change({ instruction: next });
            }}
          />
        </details>
      </SettingsRow>
    );
  };
  return (
    <SettingsPageContainer>
      <div id="workflow-roles" className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-1.5">
          <h2 className="text-base font-semibold">{gt`Workflow presets`}</h2>
          <p className="text-sm text-muted-foreground">
            {gt`Changes save on this device and apply to new tasks sent from the composer. Running tasks keep their roles.`}
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {gt`Each role uses its own provider’s CLI and enabled MCP tools. Only the worker is instructed to edit files.`}{" "}
            <Link
              className="underline underline-offset-2"
              to="/settings/providers"
            >{gt`Providers`}</Link>
            {" · "}
            <Link className="underline underline-offset-2" to="/settings/tools">{gt`Tools`}</Link>
          </p>
          {!settings.workflowsEnabled && (
            <Link className="text-sm underline" to="/settings/labs" hash="workflows-beta">
              {gt`Enable Workflows in Labs`}
            </Link>
          )}
          {duplicateReviewModels(profile) && (
            <p role="alert" className="text-sm text-warning-foreground">
              {gt`Choose different models for A and B in each pair.`}
            </p>
          )}
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() =>
            save({ ...defaultProfile, maxRounds: profile.maxRounds ?? defaultReviewRounds })
          }
        >
          {gt`Reset roles`}
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-40 max-w-64 flex-1">
          <Select
            value={current.id}
            onValueChange={(value) => {
              if (value) {
                select(value);
                setDeleting(null);
              }
            }}
          >
            <SelectTrigger size="sm" aria-label={gt`Workflow preset`}>
              <SelectValue>{current.name}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="start" alignItemWithTrigger={false}>
              {profiles.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.name}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
        {current.id !== defaultPresetId &&
          (deleting === current.id ? (
            <>
              <Button
                size="sm"
                type="button"
                variant="destructive-outline"
                onClick={() => {
                  remove();
                  setDeleting(null);
                }}
              >{gt`Confirm removal`}</Button>
              <Button
                size="sm"
                type="button"
                variant="ghost"
                onClick={() => setDeleting(null)}
              >{gt`Cancel`}</Button>
            </>
          ) : (
            <Button
              size="sm"
              type="button"
              variant="ghost-muted"
              onClick={() => setDeleting(current.id)}
            >{gt`Remove preset`}</Button>
          ))}
        <div className="ms-auto flex min-w-48 flex-1 items-center gap-2">
          <Input
            size="sm"
            maxLength={36}
            value={name}
            placeholder={gt`New preset name`}
            aria-label={gt`New preset name`}
            onChange={(event) => setName(event.currentTarget.value)}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!canDuplicate}
            onClick={() => {
              duplicate(name.trim());
              setName("");
              setDeleting(null);
            }}
          >{gt`Save a copy`}</Button>
        </div>
      </div>
      <SettingsSection title={gt`Run settings`}>
        <SettingsRow
          title={gt`Maximum rounds`}
          description={gt`One signed assignment counts as one round. Read-only questions and minor adjustments do not use another round.`}
          control={
            <Select
              value={String(profile.maxRounds ?? defaultReviewRounds)}
              onValueChange={(value) => {
                const maxRounds = reviewRoundLimits.find((n) => String(n) === value);
                if (maxRounds) save((old) => ({ ...old, maxRounds }));
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Maximum rounds`}>
                <SelectValue>{gt`Round limit ${{ limit: profile.maxRounds ?? defaultReviewRounds }}`}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {reviewRoundLimits.map((limit) => (
                  <SelectItem
                    key={limit}
                    value={String(limit)}
                  >{gt`Round limit ${{ limit }}`}</SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
      </SettingsSection>
      <SettingsSection
        title={gt`Core roles`}
        description={gt`A and B review the plan and the result in separate threads. Both must pass.`}
      >
        {primary.map(roleRow)}
      </SettingsSection>
      <SettingsSection title={gt`Optional roles`}>
        <SettingsRow
          title={gt`UI designer`}
          description={gt`Automatic adds a design pass when both planners identify layout or interaction work.`}
          control={
            <Select
              value={ui}
              onValueChange={(value) => {
                if (value === "auto" || value === "always" || value === "never")
                  save({ ...profile, ui: value });
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`When to use the UI designer`}>
                <SelectValue>{uiModes[ui]}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {(["auto", "always", "never"] as const).map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    {uiModes[mode]}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
        <details className="px-4 py-3 text-sm">
          <summary className="cursor-pointer text-muted-foreground hover:text-foreground">{gt`Advanced role settings`}</summary>
          {ui !== "never" &&
            roleRow([
              "designer",
              gt`Designer model`,
              gt`Proposes layout, interaction states and visual checks before the plan is merged.`,
            ])}
          <SettingsRow
            title={gt`Independent verifier`}
            description={gt`Run extra checks in a new thread before A and B review the result.`}
            control={
              <Switch
                checked={verify}
                onCheckedChange={(value) => save({ ...profile, verify: value })}
                aria-label={gt`Independent verifier`}
              />
            }
          />
          {verify &&
            roleRow([
              "qa",
              gt`Verification model`,
              gt`Checks the result in a separate thread and collects evidence.`,
            ])}
          <SettingsRow
            title={gt`Separate review models`}
            description={gt`Select a different pair for final review. By default the planning models return in new threads.`}
            control={
              <Switch
                checked={separateReviews}
                onCheckedChange={(value) => save({ ...profile, separateReviews: value })}
                aria-label={gt`Separate review models`}
              />
            }
          />
          {separateReviews &&
            roleRow([
              "reviewerA",
              gt`Reviewer A`,
              gt`Grades the evidence and checks B’s findings.`,
            ])}
          {separateReviews &&
            roleRow([
              "reviewerB",
              gt`Reviewer B`,
              gt`Reviews independently and checks A’s findings. Both must pass.`,
            ])}
        </details>
      </SettingsSection>
    </SettingsPageContainer>
  );
}
