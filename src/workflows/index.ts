import {
  schemaWorkflow,
  validateWorkflow,
  PropWorkflow,
} from "./workflowRegistry.type";
import { workflowMomoSalesbot } from "./momo/salesbot";
import { workflowBusinessOnboarding } from "./momo/onboarding";
import { workflowJoker } from "./joker";
import { workflowDeepseekReasoning } from "./deepseek";

const workflows: Record<string, PropWorkflow> = {};

// ? Register a workflow — parses and structurally validates at startup, so a
//   malformed workflow fails fast at boot rather than mid-run.
export function registerWorkflow(def: PropWorkflow) {
  const parsed = schemaWorkflow.parse(def);
  validateWorkflow(parsed);
  workflows[parsed.id] = parsed;
}

// ? Get workflow by id
export function getWorkflow(id: string): PropWorkflow | undefined {
  return workflows[id];
}

registerWorkflow(workflowMomoSalesbot);
registerWorkflow(workflowBusinessOnboarding);
registerWorkflow(workflowJoker);
registerWorkflow(workflowDeepseekReasoning);
