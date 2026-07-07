import "dotenv/config";
import { logger } from "@/shared/logging";

// Importing the orchestrator worker instantiates the BullMQ workers, starts the
// reconciler, and installs SIGINT/SIGTERM shutdown handlers. The BullMQ workers
// keep the event loop alive.
import "@/orchestrator/worker/index";

logger.info(
  { event: "worker.process.started" },
  "mint-ai worker process started",
);
