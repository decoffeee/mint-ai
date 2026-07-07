import "dotenv/config";
import { logger } from "@/shared/logging";
import { startWorkers, closeWorkers } from "@/orchestrator/worker/index";
import { closeRedis } from "@/shared/redis/redis";
import { closeDb } from "@/db";

// The worker process owns the BullMQ workers + reconciler lifecycle.
startWorkers();
logger.info(
  { event: "worker.process.started" },
  "mint-ai worker process started",
);

// Graceful shutdown: stop workers/reconciler, then close datastores.
let shuttingDown = false;
const shutdown = async () => {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ event: "worker.shutdown" }, "Shutting down worker process");
  await closeWorkers();
  await closeDb();
  await closeRedis();
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
