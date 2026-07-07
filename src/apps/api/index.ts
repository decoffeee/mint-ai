import Fastify from "fastify";

import { routeV1 } from "./routes/v1";
import authPlugin from "./plugins/auth";
//plugins
import { registerSecurity } from "./plugins/security";
import { envVar } from "@/shared/env";
import { closeRedis } from "@/shared/redis/redis";
import { closeDb } from "@/db";

import "dotenv/config";
// NOTE: the worker runs as a SEPARATE process (src/apps/worker) — start it with
// `npm run dev:worker`. The API no longer runs BullMQ workers in-process.

// ? Entry point: creates and starts the Fastify server
async function main() {
  const app = Fastify({
    // ? Configure logging (Pino + pretty print + redaction of secrets)
    // logger: {
    //   transport: {
    //     target: "pino-pretty",
    //     options: { colorize: true },
    //   },
    //   redact: {
    //     paths: [
    //       "req.headers.authorization", // ? Hide auth tokens
    //       "req.headers.cookie", // ? Hide cookies
    //       "res.headers['set-cookie']", // ? Hide set-cookie headers
    //       "apiKey", // ? Hide API keys
    //     ],
    //     censor: "[REDACTED]",
    //   },
    // },
  });

  // ? Register auth plugin
  await app.register(authPlugin);

  // ? Hook: attaches unique requestId to each request log (traceability)
  app.addHook("onRequest", async (req, reply) => {
    req.log = req.log.child({ requestId: crypto.randomUUID() });
  });

  // ? Register custom routes (currently just /v1/healthz)
  routeV1.health.healthCheck(app);
  registerSecurity(app);

  app.addHook("onRequest", (req, reply, next) => {
    const origin = req.headers.origin as string | undefined;
    (reply as any).corsOrigin = origin;
    if (req.method === "OPTIONS") {
      reply.code(204).send();
      return;
    }
    next();
  });

  app.addHook("onSend", (req, reply, payload, next) => {
    const corsOrigins =
      envVar("CORS_ORIGINS") || "http://localhost:3000";

    if (corsOrigins === "*") {
      reply.header("Access-Control-Allow-Origin", "*");
      reply.header("Access-Control-Allow-Headers", "content-type");
      reply.header("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
    } else {
      const origin = (reply as any).corsOrigin;
      if (origin) {
        reply.header("Access-Control-Allow-Origin", origin);
        reply.header("Vary", "Origin");
        reply.header("Access-Control-Allow-Credentials", "false");
        reply.header("Access-Control-Allow-Headers", "content-type");
        reply.header("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
      }
    }
    next();
  });
  await routeV1.runs.post(app);
  await routeV1.runs.stream(app);
  await routeV1.runs.chat(app);
  await routeV1.runs.deepseek(app);
  await routeV1.runs.testApi(app);
  // Register the parameterized status route LAST so its /:runId pattern does
  // not shadow the more specific /v1/runs/* routes above.
  await routeV1.runs.status(app);

  // ? Server startup configuration (port from env or fallback to 3000)
  const port = Number(envVar("PORT")) || 3000;

  // ? Graceful shutdown: drain HTTP (incl. in-flight SSE), then close resources.
  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info("Shutting down API");
    await app.close();
    await closeDb();
    await closeRedis();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  try {
    // ? Start listening on all interfaces (0.0.0.0)
    await app.listen({ port, host: "0.0.0.0" });
    app.log.info(`API running on port ${port}`);
  } catch (err) {
    // ? Log startup errors and exit process
    app.log.error({ err }, "Failed to start server");
    process.exit(1);
  }
}

// ? Kick off the server bootstrap
main();
