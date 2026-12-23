import { Link } from "@tanstack/react-router";
import type { ProviderInstanceId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  CheckIcon,
  ChevronRightIcon,
  SlidersHorizontalIcon,
  WorkflowIcon,
  XIcon,
} from "lucide-react";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import type { ReviewDraft, ReviewOptions } from "./dualReviewDesktop";
import type { RoleName, WorkflowPreset } from "./dualReviewRoles";
import { getTriggerDisplayModelName, type ModelEsque } from "./providerIconUtils";

export interface ReviewPicker {
  selected: string | null;
  label: string;
  profiles: readonly WorkflowPreset[];
  selectSettings: (id: string) => void;
  reason: string | null;
  onChange: (id: string | null) => void;
}

type PreviewProps = {
  picker: ReviewPicker;
  preview: string | null;
  onClose: () => void;
};

function previewPreset(picker: ReviewPicker, preview: string | null) {
  return (
    picker.profiles.find((profile) => profile.id === (preview ?? picker.selected)) ??
    picker.profiles[0]
  );
}

export function WorkflowList({
  picker,
  preview,
  onPreview,
  onClose,
}: PreviewProps & {
  onPreview: (id: string) => void;
}) {
  const gt = useGT();
  const active = previewPreset(picker, preview);
  return (
    <div className="flex min-w-0 flex-1 flex-col border-l border-border/70 text-sm">
      <div className="border-b border-border/70 px-3 py-2.5 font-medium">{gt`Workflows`}</div>
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {picker.profiles.map((item) => (
          <Button
            type="button"
            variant={active?.id === item.id ? "secondary" : "ghost"}
            key={item.id}
            className="w-full justify-start text-start"
            aria-pressed={picker.selected === item.id}
            data-workflow-choice={item.id}
            disabled={picker.reason !== null}
            onFocus={() => onPreview(item.id)}
            onPointerEnter={() => onPreview(item.id)}
            onKeyDown={(event) => {
              const target = event.currentTarget;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const next =
                  event.key === "ArrowDown"
                    ? target.nextElementSibling
                    : target.previousElementSibling;
                if (next && "focus" in next && typeof next.focus === "function") next.focus();
              } else if (event.key === "ArrowLeft") {
                event.preventDefault();
                target
                  .closest("[data-model-picker-content]")
                  ?.querySelector<HTMLElement>("[data-model-picker-workflows] button")
                  ?.focus();
              }
            }}
            onClick={() => {
              if (picker.selected !== item.id) picker.onChange(item.id);
              onClose();
            }}
          >
            <WorkflowIcon className="size-4" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{item.name}</span>
            {picker.selected === item.id && <CheckIcon aria-hidden className="size-3.5" />}
          </Button>
        ))}
        <p className="px-2.5 py-2 text-xs leading-relaxed text-muted-foreground">
          {picker.reason ??
            gt`Simple questions go to the worker. New tasks get plan and result reviews. Minor updates stay with the worker.`}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-1 border-t border-border/70 px-3 py-2.5 text-xs text-muted-foreground">
        <Link
          to="/settings/workflow-roles"
          onClick={() => {
            if (active) picker.selectSettings(active.id);
            onClose();
          }}
          className="flex items-center gap-1.5 hover:text-foreground"
        >
          <SlidersHorizontalIcon aria-hidden className="size-3.5" />
          {gt`Manage presets`}
        </Link>
        <Link
          to="/workflows"
          search={{ definitions: true }}
          onClick={onClose}
          className="flex items-center gap-1 hover:text-foreground"
        >
          {gt`Workflow definitions`}
          <ChevronRightIcon aria-hidden className="size-3" />
        </Link>
      </div>
    </div>
  );
}

export function WorkflowSummary({
  picker,
  preview,
  entries,
  options,
  onClose,
}: PreviewProps & {
  entries: readonly ProviderInstanceEntry[];
  options: ReadonlyMap<ProviderInstanceId, readonly ModelEsque[]>;
}) {
  const gt = useGT();
  const active = previewPreset(picker, preview);
  if (!active) return null;
  const { roles, separateReviews, verify, ui } = active.profile;
  const rows: [RoleName, string][] = [
    ["plannerA", separateReviews ? gt`Planner A` : gt`Planner and reviewer A`],
    ["plannerB", separateReviews ? gt`Planner B` : gt`Planner and reviewer B`],
    ["coordinator", gt`Coordinator`],
    ["worker", gt`Worker`],
  ];
  if (separateReviews) rows.push(["reviewerA", gt`Reviewer A`], ["reviewerB", gt`Reviewer B`]);
  if (verify) rows.push(["qa", gt`Independent verifier`]);
  if (ui !== "never")
    rows.push(["designer", ui === "auto" ? gt`UI designer · Auto` : gt`UI designer`]);
  return (
    <div className="flex min-h-0 flex-1 flex-col text-xs" data-workflow-summary>
      <div className="truncate border-b border-border/70 px-3 py-2.5 text-sm font-medium">
        {active.name}
      </div>
      <dl className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3 py-2">
        {rows.map(([key, title]) => {
          const { model, instanceId, options: selected } = roles[key].selection;
          const driver = entries.find((item) => item.instanceId === instanceId)?.driverKind;
          const modelOption = options.get(instanceId)?.find((item) => item.slug === model);
          const name = modelOption ? getTriggerDisplayModelName(modelOption, driver) : model;
          const strength = selected?.[0]?.value;
          return (
            <div key={key}>
              <dt className="truncate text-muted-foreground">{title}</dt>
              <dd className="flex min-w-0 items-baseline gap-1 font-medium">
                <span className="min-w-0 flex-1 truncate">{name}</span>
                {typeof strength === "string" && (
                  <span className="text-2xs font-normal text-muted-foreground">{strength}</span>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      <Link
        className="flex items-center justify-between border-t border-border/70 px-3 py-2.5 text-muted-foreground hover:text-foreground"
        to="/settings/workflow-roles"
        onClick={() => {
          picker.selectSettings(active.id);
          onClose();
        }}
      >
        {gt`Workflow roles`}
        <ChevronRightIcon aria-hidden className="size-3" />
      </Link>
    </div>
  );
}

export function DualReviewControls({
  draft,
  label,
  onSettings,
  onChange,
  onClose,
  reason,
  isGoal,
}: {
  draft: ReviewDraft;
  label: string;
  onSettings: () => void;
  onChange: (options: Partial<ReviewOptions>) => void;
  onClose: () => void;
  reason: string | null;
  isGoal: boolean;
}) {
  const gt = useGT();
  return (
    <fieldset
      disabled={draft.busy}
      data-dual-review-options="true"
      className="mx-2 mb-1 flex min-w-0 flex-col gap-1 py-1 text-xs"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
        <SharedTooltipTrigger
          render={<span className="flex min-w-0 max-w-48 items-center gap-1.5 font-medium" />}
          label={gt`Independent task in ${{ project: draft.project }}. No chat history is included. The worker can edit files.`}
        >
          <WorkflowIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
          <span className="truncate">{label}</span>
          {isGoal && <span className="text-muted-foreground">/goal</span>}
        </SharedTooltipTrigger>
        <label className="ms-auto flex cursor-pointer items-center gap-1.5 text-muted-foreground hover:text-foreground">
          <Checkbox
            checked={draft.approvePlan}
            onCheckedChange={(approvePlan) => onChange({ approvePlan })}
          />
          {gt`Approve plan first`}
        </label>
        <Link
          className="flex shrink-0 items-center gap-1 text-muted-foreground hover:text-foreground"
          to="/settings/workflow-roles"
          onClick={onSettings}
        >
          <SlidersHorizontalIcon aria-hidden className="size-3.5" />
          {gt`Workflow roles`}
        </Link>
        <Button
          type="button"
          size="icon-micro"
          variant="ghost-muted"
          aria-label={gt`Return to normal chat`}
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </div>
      {draft.busy ? (
        <span role="status">{gt`Starting dual review…`}</span>
      ) : (
        reason && (
          <span role="alert" className="text-warning-foreground">
            {reason}
          </span>
        )
      )}
    </fieldset>
  );
}
