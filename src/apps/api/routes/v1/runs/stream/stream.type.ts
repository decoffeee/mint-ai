import { z } from "zod";

export const schemaRunEvent = z.object({
  runId: z.string(),
  type: z.enum([
    "run.started",
    "node.started",
    "token",
    "node.completed",
    "node.failed",
    "edge.followed",
    "run.completed",
    "run.failed",
    "run.cancelled",
    "error",
  ]),
  data: z.unknown().optional(),
  /** Monotonic per-run sequence (persisted events); absent for token. */
  seq: z.number().optional(),
});

export type PropRunEvent = z.infer<typeof schemaRunEvent>;
