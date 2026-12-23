import { createFileRoute } from "@tanstack/react-router";
import { WorkflowRolesSettings } from "../components/settings/WorkflowRolesSettings";

export const Route = createFileRoute("/_chat/settings/workflow-roles")({
  component: WorkflowRolesSettings,
});
