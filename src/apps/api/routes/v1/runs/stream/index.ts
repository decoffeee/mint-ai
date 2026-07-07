import { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { eventBus } from "@/shared/events/eventBus";
import { getRunEvents } from "@/shared/events/runEvents";
import { schemaRunEvent } from "./stream.type";

/**
 * SSE stream with catch-up.
 *
 * A client that connects after some events (or after the run finished) still
 * receives the full history: we subscribe live FIRST (buffering), replay the
 * persisted events by seq, then flush buffered live events newer than the last
 * replayed seq. Live-only `token` events (no seq) are always forwarded.
 */
async function handleStream(
  req: FastifyRequest<{ Params: { runId: string } }>,
  reply: FastifyReply,
) {
  const { runId } = req.params;

  reply.raw.setHeader("Content-Type", "text/event-stream");
  reply.raw.setHeader("Cache-Control", "no-cache");
  reply.raw.setHeader("Connection", "keep-alive");
  reply.raw.flushHeaders?.();

  const send = (event: unknown) => {
    try {
      const parsed = schemaRunEvent.parse(event);
      reply.raw.write(`event: ${parsed.type}\n`);
      reply.raw.write(`data: ${JSON.stringify(parsed)}\n\n`);
    } catch (err) {
      req.log.error({ err }, "Invalid event for SSE stream");
    }
  };

  // Subscribe live first; buffer until replay is done. Await the SUBSCRIBE so no
  // event published during the replay window is dropped before the buffer exists.
  let replaying = true;
  const buffered: Array<{ runId: string; type: string; data?: unknown; seq?: number }> = [];
  const unsubscribe = await eventBus.subscribeAndWait(runId, (ev) => {
    if (replaying) buffered.push(ev);
    else send(ev);
  });

  // Replay persisted history.
  let lastSeq = 0;
  try {
    const history = await getRunEvents(runId, 0);
    for (const h of history) {
      const seq = Number(h.seq);
      send({ runId, type: h.type, data: h.payload, seq });
      lastSeq = seq;
    }
  } catch (err) {
    req.log.error({ err, runId }, "Failed to replay run events");
  }

  // Flush anything that arrived during replay: live-only (no seq) or newer.
  replaying = false;
  for (const ev of buffered) {
    if (ev.seq === undefined || ev.seq > lastSeq) send(ev);
  }

  const heartbeat = setInterval(() => {
    reply.raw.write(`event: heartbeat\ndata: {}\n\n`);
  }, 15000);

  req.raw.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
}

export async function routeRunsStream(app: FastifyInstance) {
  // EventSource cannot set custom headers, so SSE is unauthenticated here
  // (production: pass a token via query param or use WebSocket).
  app.get<{ Params: { runId: string } }>("/v1/runs/:runId/stream", handleStream);
  app.get<{ Params: { runId: string } }>("/v1/runs/:runId/events", handleStream);
}
