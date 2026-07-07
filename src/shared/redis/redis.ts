import Redis from "ioredis";
import { logger } from "@/shared/logging";
import { envVar } from "@/shared/env";
import "dotenv/config";

let redisClient: Redis | null = null;
let redisSubscriber: Redis | null = null;
let bullClient: Redis | null = null;

/**
 * Dedicated Redis connection for BullMQ (queues + workers).
 *
 * BullMQ workers issue blocking commands (BRPOPLPUSH) that monopolize a
 * connection, so they must not share the app's command/publish connection.
 * `maxRetriesPerRequest: null` is required by BullMQ.
 */
export function getBullClient(): Redis {
  if (!bullClient) {
    const url = envVar("REDIS_URL");
    if (!url) throw new Error("Missing env: MINT_REDIS_URL");
    bullClient = new Redis(url, { maxRetriesPerRequest: null });
    bullClient.on("error", (err) =>
      logger.error({ event: "redis.bull.error", err }, "Redis (bull) error"),
    );
  }
  return bullClient;
}

/** Quit every Redis connection this process opened (graceful shutdown). */
export async function closeRedis(): Promise<void> {
  await Promise.allSettled([
    redisClient?.quit(),
    redisSubscriber?.quit(),
    bullClient?.quit(),
  ]);
  redisClient = null;
  redisSubscriber = null;
  bullClient = null;
}

/**
 * Singleton Redis subscriber — separate connection required for pub/sub mode.
 * Must not be reused for general commands once subscribed.
 */
export function getRedisSubscriber(): Redis {
  if (!redisSubscriber) {
    const url = envVar("REDIS_URL");
    if (!url) throw new Error("Missing env: MINT_REDIS_URL");

    redisSubscriber = new Redis(url);

    redisSubscriber.on("connect", () =>
      logger.info(
        { event: "redis.subscriber.connected" },
        "Redis subscriber connected",
      ),
    );
    redisSubscriber.on("error", (err) =>
      logger.error(
        { event: "redis.subscriber.error", err },
        "Redis subscriber error",
      ),
    );
  }
  return redisSubscriber;
}

/**
 * Singleton Redis client
 */
export function getRedisClient(): Redis {
  if (!redisClient) {
    const url = envVar("REDIS_URL");
    if (!url) {
      throw new Error("Missing env: MINT_REDIS_URL");
    }

    redisClient = new Redis(url, {
      maxRetriesPerRequest: null, // ✅ Required for BullMQ compatibility
    });

    redisClient.on("connect", () =>
      logger.info(
        {
          event: "redis.connected",
          url,
        },
        "Redis connected and ready to process jobs",
      ),
    );

    redisClient.on("error", (err) =>
      logger.error(
        {
          event: "redis.error",
          url,
          err,
        },
        "Redis connection error",
      ),
    );

    redisClient.on("close", () =>
      logger.warn(
        {
          event: "redis.closed",
          url,
        },
        "Redis connection closed",
      ),
    );
  }

  return redisClient;
}
