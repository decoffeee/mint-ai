import { getRedisClient, getRedisSubscriber } from "@/shared/redis/redis";

type RunEvent = {
  runId: string;
  type: string;
  data?: any;
  /** Monotonic per-run sequence for persisted events; absent for live-only (token). */
  seq?: number;
};

type Listener = (event: RunEvent) => void;

class EventBus {
  private listeners: Record<string, Listener[]> = {};
  private initialized = false;

  private ensureInitialized() {
    if (this.initialized) return;
    this.initialized = true;

    const sub = getRedisSubscriber();
    sub.on("message", (channel: string, message: string) => {
      try {
        const event: RunEvent = JSON.parse(message);
        const fns = this.listeners[event.runId];
        if (!fns) return;
        for (const fn of fns) fn(event);
      } catch {
        // malformed message — ignore
      }
    });
  }

  private register(runId: string, fn: Listener): () => void {
    this.listeners[runId] ??= [];
    this.listeners[runId].push(fn);
    return () => {
      const fns = this.listeners[runId];
      if (!fns) return;
      this.listeners[runId] = fns.filter((l) => l !== fn);
      if (!this.listeners[runId].length) {
        delete this.listeners[runId];
        getRedisSubscriber().unsubscribe(`run:${runId}:events`);
      }
    };
  }

  subscribe(runId: string, fn: Listener) {
    this.ensureInitialized();
    if (!this.listeners[runId]) getRedisSubscriber().subscribe(`run:${runId}:events`);
    return this.register(runId, fn);
  }

  /**
   * Like {@link subscribe} but AWAITS the Redis SUBSCRIBE before resolving, so
   * no event published after this resolves can be missed. Callers that must not
   * lose a fast run's terminal event (sync request/response endpoints) use this
   * — a plain `subscribe()` returns before SUBSCRIBE has taken effect, leaving a
   * gap where `run.completed` can be published to no one.
   */
  async subscribeAndWait(runId: string, fn: Listener): Promise<() => void> {
    this.ensureInitialized();
    if (!this.listeners[runId]) {
      await getRedisSubscriber().subscribe(`run:${runId}:events`);
    }
    return this.register(runId, fn);
  }

  emitEvent(event: RunEvent) {
    getRedisClient().publish(
      `run:${event.runId}:events`,
      JSON.stringify(event),
    );
  }
}

export const eventBus = new EventBus();
