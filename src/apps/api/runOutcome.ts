import { eventBus } from "@/shared/events/eventBus";
import { getRun } from "@/shared/runState";

export type RunOutcome =
  | { status: "completed"; output: any }
  | { status: "failed"; error: any };

const TERMINAL = new Set(["completed", "failed", "cancelled"]);

/**
 * Wait for a run to reach a terminal state, race-free, for sync request/response
 * endpoints (`/chat`, `/deepseek`, `/onboarding`).
 *
 * Three layers close every gap the old per-endpoint listeners had:
 *   1. Subscribe live FIRST, awaiting the Redis SUBSCRIBE (so no event slips
 *      through before the subscription is active).
 *   2. Then read durable state — if the run already finished (before or during
 *      subscribe), resolve from Postgres. Live pub/sub is best-effort and a fast
 *      run can complete before any subscriber exists; the DB is the source of
 *      truth. This is the replay the old code lacked.
 *   3. Otherwise the now-active live subscription delivers the terminal event,
 *      bounded by `timeoutMs` so a lost event can never hang the request forever
 *      (the old `/onboarding` had no timeout at all).
 *
 * Because step 2 runs after the subscription is active, a completion at any
 * instant is caught by either the DB read or the live event — never both-missed.
 */
export async function awaitRunOutcome(
  runId: string,
  timeoutMs = 60_000,
): Promise<RunOutcome> {
  let resolveOutcome!: (o: RunOutcome) => void;
  let rejectOutcome!: (e: Error) => void;
  const outcome = new Promise<RunOutcome>((res, rej) => {
    resolveOutcome = res;
    rejectOutcome = rej;
  });

  let settled = false;
  let unsub: () => void = () => {};
  let timer: NodeJS.Timeout | undefined;

  const cleanup = () => {
    unsub();
    if (timer) clearTimeout(timer);
  };
  const resolve = (o: RunOutcome) => {
    if (settled) return;
    settled = true;
    cleanup();
    resolveOutcome(o);
  };
  const reject = (e: Error) => {
    if (settled) return;
    settled = true;
    cleanup();
    rejectOutcome(e);
  };

  const fromTerminal = (status: string, output: unknown, error: unknown): RunOutcome =>
    status === "completed"
      ? { status: "completed", output }
      : { status: "failed", error: error ?? { reason: status } };

  // 1. Live subscription first (awaited SUBSCRIBE).
  unsub = await eventBus.subscribeAndWait(runId, (event) => {
    if (event.type === "run.completed") {
      resolve({ status: "completed", output: event.data?.output });
    } else if (event.type === "run.failed") {
      resolve({ status: "failed", error: event.data?.error });
    }
  });

  // 2. Durable catch-up for a run that already finished.
  try {
    const run = await getRun(runId);
    if (run && TERMINAL.has(run.status)) {
      resolve(fromTerminal(run.status, run.output, run.error));
    }
  } catch {
    // Fall through to the live/timeout path.
  }

  // 3. Bounded wait for the live terminal event.
  if (!settled) {
    timer = setTimeout(
      () => reject(new Error(`Run ${runId} did not finish within ${timeoutMs}ms`)),
      timeoutMs,
    );
  }

  return outcome;
}
