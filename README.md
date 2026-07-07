# mint-ai – AI-First Workflow Orchestration

> A Node.js microservice for executing graph-based AI workflows with LLM reasoning, tool invocation, and real-time streaming.
>
> **Naming:** the project standardized on **mint-ai** (formerly "sAgent v2" / `vAgent_v2`). Config env vars are moving from the `VAGENT_*` prefix to `MINT_*`; the old `VAGENT_*` names still work as a fallback (see [Environment Variables](#-environment-variables)).

## 🚀 Quick Start

```bash
# 1. Setup
pnpm install
# Create .env with at least:
#   MINT_REDIS_URL=redis://localhost:6379
#   MINT_DATABASE_URL=postgresql://user@localhost:5432/mint_ai
#   DEEPSEEK_API_KEY=sk-...

# 2. Start Redis + Postgres, then run migrations
npm run redis-start
npm run migrate

# 3. Start the API and the worker as SEPARATE processes (two terminals)
npm run dev          # Fastify API
npm run dev:worker   # BullMQ worker + reconciler

# 4. Test (note: the message goes inside `input`)
curl -X POST http://localhost:3000/v1/runs/chat \
  -H "Content-Type: application/json" \
  -d '{"sessionId":"test","input":{"message":"Hi!"}}'
```

**Response:**

```json
{
  "runId": "…",
  "reply": "Hello! How can I help you today?",
  "summary": {}
}
```

## 📚 Documentation

| Document                                                | Purpose                              |
| ------------------------------------------------------- | ------------------------------------ |
| **[docs/00-INDEX.md](docs/00-INDEX.md)**                | Navigation hub, role-based guides    |
| **[docs/01-OVERVIEW.md](docs/01-OVERVIEW.md)**          | What mint-ai is & key concepts       |
| **[docs/02-GETTING-STARTED.md](docs/02-GETTING-STARTED.md)** | Setup, run locally, test        |
| **[docs/03-ARCHITECTURE.md](docs/03-ARCHITECTURE.md)**  | System design & data flows           |
| **[docs/04-WORKFLOWS.md](docs/04-WORKFLOWS.md)**        | Creating workflows                   |
| **[docs/05-EXECUTORS.md](docs/05-EXECUTORS.md)**        | Building executors                   |
| **[docs/SYSTEM-INTERNALS.md](docs/SYSTEM-INTERNALS.md)** | As-built internals & known gaps      |
| **[docs/decisions/](docs/decisions/)**                  | Architecture decision records        |

## 🎯 What Is mint-ai?

**mint-ai** is a platform for orchestrating **AI-first workflows**:

- **Graph-based execution** – Define workflows as directed graphs of nodes
- **LLM reasoning** – Integrate DeepSeek, OpenAI, or Claude
- **Tool invocation** – AI autonomously calls APIs (max 3 iterations)
- **Session memory** – Bounded conversation history with summarization
- **Real-time streaming** – Token-by-token updates via Server-Sent Events
- **Type-safe** – TypeScript + Zod validation throughout
- **Horizontally scalable** – Distributed job processing via BullMQ

## 🏗️ Key Concepts

### Workflows

A directed graph of **nodes** (execution units) connected by **edges**.

```
[guard.policy] ──> [agents.reasoning] ──> [tools.apiCall]
   (validate)        (AI reasoning)       (call API)
```

### Sessions

User conversations with:

- **Message history** – Last N messages (bounded)
- **Session summary** – Persistent context across turns

### Runs

Single workflow execution with:

- Status tracking (queued → running → completed/failed)
- Real-time event streaming
- Result storage

## 🔌 API Reference

| Endpoint                 | Method | Purpose                          |
| ------------------------ | ------ | -------------------------------- |
| `/v1/runs`               | POST   | Enqueue workflow (returns runId) |
| `/v1/runs/:runId/stream` | GET    | Stream events (SSE)              |
| `/v1/runs/chat`          | POST   | Synchronous chat (joker.chatbot) |
| `/v1/healthz`            | GET    | Health check                     |

> `GET /v1/runs/:runId` (run status) is **not implemented yet** — runs are not
> persisted. It arrives with the durable spine (see
> [docs/decisions/001-durable-spine.md](docs/decisions/001-durable-spine.md)).

### Example: Enqueue a Workflow

```bash
curl -X POST http://localhost:3000/v1/runs \
  -H "Content-Type: application/json" \
  -d '{
    "workflowId": "momo.salesbot",
    "sessionId": "user-123",
    "input": { "message": "Hello" }
  }'

# Response:
# {"runId":"run-abc-123","status":"queued"}
```

### Example: Stream Events

```bash
curl -N http://localhost:3000/v1/runs/run-abc-123/stream

# Output:
# event: run.started
# event: node.started
# event: token
# data: {"partial":"Hello"}
# event: node.finished
# event: run.finished
```

## 📦 Core Components

| Component             | Location                   | Purpose                   |
| --------------------- | -------------------------- | ------------------------- |
| **Fastify API**       | `src/apps/api/`            | HTTP server + routes      |
| **BullMQ Queue**      | `src/orchestrator/queue/`  | Job persistence & retry   |
| **Worker Pool**       | `src/orchestrator/worker/` | Job processing            |
| **Executor Registry** | `src/executors/`           | Maps node kind → function |
| **Session Memory**    | `src/shared/memory/`       | Redis-backed history      |
| **Event Bus**         | `src/shared/events/`       | Pub/sub for SSE           |

## ⚙️ Requirements

- **Node.js** 20 LTS
- **Redis** 7+
- **DeepSeek API key** (get from [platform.deepseek.com](https://platform.deepseek.com/api/keys))

## 🔧 Environment Variables

> Config vars use the `MINT_*` prefix; the legacy `VAGENT_*` names still work as
> a fallback (resolved by `src/shared/env/index.ts`). New names take precedence.

**Required:**

- `MINT_REDIS_URL` – Redis connection (e.g. `redis://localhost:6379`)
- `DEEPSEEK_API_KEY` – LLM API key (add `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` to use those providers)

**Recommended:**

- `MINT_PORT` – Server port (default: 3000)
- `MINT_WORKER_CONCURRENCY` – Worker concurrency
- `MINT_MEMORY_MAX_MESSAGES` – Messages retained per session (default: 20)
- `MINT_MEMORY_TTL_SECONDS` – Session TTL in seconds (default: 3600)
- `NODE_ENV` – Environment (default: development)
- `LOG_LEVEL` – Logging level (default: info)

## 🚀 Common Patterns

### Multi-Turn Conversation

```bash
# Turn 1
curl -X POST http://localhost:3000/v1/runs/chat \
  -d '{"sessionId":"alice","input":{"message":"What is AI?"}}'

# Turn 2 (context preserved)
curl -X POST http://localhost:3000/v1/runs/chat \
  -d '{"sessionId":"alice","input":{"message":"How does it work?"}}'
```

### Real-Time Streaming

```javascript
const res = await fetch("http://localhost:3000/v1/runs", {
  method: "POST",
  body: JSON.stringify({
    workflowId: "momo.salesbot",
    sessionId: "user-123",
    input: { message: "Hello" },
  }),
});

const { runId } = await res.json();
const es = new EventSource(`http://localhost:3000/v1/runs/${runId}/stream`);

es.addEventListener("token", (e) => {
  console.log(JSON.parse(e.data).partial);
});
```

### Tool-Calling Loop

Configure tools in workflow → AI autonomously calls APIs → Reports results.

## 📖 Workflows

### momo.salesbot

Multi-turn sales conversations with AI reasoning.

```
guard.policy (validate) ──> agents.reasoning (LLM reply)
```

### business.onboarding

Guided onboarding with API integration and tool-calling.

```
guard.policy ──> agents.reasoning (with tools: createBusinessRecord)
```

## 🧪 Testing

### Health Check

```bash
curl http://localhost:3000/v1/healthz
```

### Simple Test

```bash
curl -X POST http://localhost:3000/v1/runs/chat \
  -d '{"sessionId":"test","input":{"message":"Hi!"}}'
```

### With Logs

```bash
LOG_LEVEL=debug npm run dev
```

## 📊 Architecture Highlights

✅ **Type-Safe** – Full TypeScript + Zod validation
✅ **Observable** – Structured logging, metrics, tracing
✅ **Scalable** – Distributed workers, horizontal scaling
✅ **Reliable** – Automatic retry, graceful shutdown
✅ **Testable** – Dependency injection, mockable context
✅ **Documented** – Comprehensive guides & examples

## 🔒 Security

- ✅ No secrets in source code (use .env)
- ✅ Input validation on all boundaries
- ✅ CORS configured
- ✅ API token support
- ✅ Structured logging with redaction

See [docs/09-DEPLOYMENT.md](docs/09-DEPLOYMENT.md) for production security practices.

## 📈 Performance

| Operation           | Latency  |
| ------------------- | -------- |
| Guard validation    | <50ms    |
| LLM inference       | 1-5s     |
| Tool call           | 500ms-2s |
| End-to-end workflow | 3-10s    |

## 🚢 Deployment

### Docker

```bash
docker build -t sagent .
docker run -e DEEPSEEK_API_KEY=sk-... sagent
```

### Kubernetes

See deployment docs (coming soon).

### Scaling

```bash
# Multiple workers on same Redis
MINT_WORKER_CONCURRENCY=16 npm run dev
```

## 🤝 Contributing

See [docs/05-EXECUTORS.md](docs/05-EXECUTORS.md) to implement custom executors
and node types, and [docs/04-WORKFLOWS.md](docs/04-WORKFLOWS.md) to create
workflows. As-built internals and known gaps are tracked in
[docs/SYSTEM-INTERNALS.md](docs/SYSTEM-INTERNALS.md); design decisions live in
[docs/decisions/](docs/decisions/).

## 📚 Learning Path

1. **New users:** [docs/02-GETTING-STARTED.md](docs/02-GETTING-STARTED.md)
2. **Architecture:** [docs/03-ARCHITECTURE.md](docs/03-ARCHITECTURE.md)
3. **API reference:** [docs/10-REFERENCE.md](docs/10-REFERENCE.md)
4. **Building executors:** [docs/05-EXECUTORS.md](docs/05-EXECUTORS.md)

## 🐛 Troubleshooting

**Redis connection refused?**

```bash
npm run redis-start
redis-cli ping  # Should return PONG
```

**DeepSeek key invalid?**

- Get key from [platform.deepseek.com/api/keys](https://platform.deepseek.com/api/keys)
- Add to .env: `DEEPSEEK_API_KEY=sk-...`
- Restart: `npm run dev`

**Port already in use?**

```bash
MINT_PORT=3001 npm run dev
```

See [docs/08-OBSERVABILITY.md](docs/08-OBSERVABILITY.md) for more.

## 📞 Where to look

- 📖 **Docs hub:** [docs/00-INDEX.md](docs/00-INDEX.md)
- 🏗️ **Architecture:** [docs/03-ARCHITECTURE.md](docs/03-ARCHITECTURE.md)
- 🛠️ **Executors:** [docs/05-EXECUTORS.md](docs/05-EXECUTORS.md)
- 🔎 **Internals & gaps:** [docs/SYSTEM-INTERNALS.md](docs/SYSTEM-INTERNALS.md)

## 📝 License

(License details to be added)

---

**Status:** In active development
**Version:** 2.0

Start at [docs/00-INDEX.md](docs/00-INDEX.md) → [docs/02-GETTING-STARTED.md](docs/02-GETTING-STARTED.md).
