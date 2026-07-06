import { z } from "zod";

export const schemaRunEvent = z.object({
  runId: z.string(),
  type: z.enum([
    "run.started",
    "node.started",
    "token",
    "node.finished",
    "node.failed",
    "run.finished",
    "run.failed",
    "error",
  ]),
  data: z.unknown().optional(),
});

export type PropRunEvent = z.infer<typeof schemaRunEvent>;
