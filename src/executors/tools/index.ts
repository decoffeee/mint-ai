import { toolApiCall } from "./apicall";
import { toolCheck } from "./check";

// Callable tools resolved by ctx.tools.resolve(name/type). Chat models are NOT
// tools — they're reached via ctx.models (see chatModels/factory.ts).
export const tools: any = {
  "check.default": toolCheck,
  apicall: toolApiCall,
};
