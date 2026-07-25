# Mint Upgrade Vision

> Status: Product and architecture outlook. This document explains the upgraded
> Mint vision, why it exists, what it deliberately excludes, and the strengths,
> tradeoffs, and flaws identified so far.

## 1. The vision

Mint should become a headless, durable workflow-and-agent execution Engine for
applications and automations that need reliable multi-step work.

Mint's long-term purpose is:

> Turn an authorized goal into a trustworthy, evidence-backed, recoverable
> outcome across connected systems.

Mint is not fundamentally a chatbot, a vector database, a workflow-builder UI,
or a model wrapper. It is the execution and orchestration layer that later
systems can trust.

```text
Goal or automation trigger
  → Mint Engine
  → versioned workflow / validated execution plan
  → durable step execution
  → typed results and durable events
  → structured outcome or explicit failure
```

The Engine must work without any UI. A dedicated application, API client,
scheduled job, webhook, or future Console should all use the same Engine
contracts.

## 2. The future Mint ecosystem

The future system has four distinct layers.

```text
Mint Engine
  Headless durable execution, policy context, workflows, plans, retries,
  cancellation, recovery, results, and events.

Mint Adapters
  Typed, governed connections to private data backends, public research,
  external APIs, and future action systems.

Mint Console
  Optional testing, administration, run inspection, observability, and tuning
  UI. It is not required for production execution and is not a visual workflow
  builder.

Mint Factory (.claude)
  Development-time system that turns an approved idea into versioned
  connections, tools, agents, workflows, tests, evaluation cases, and docs.
```

Dedicated project applications remain free to build their own user experience
on top of Mint Engine. Some projects may use only automation and never expose
Mint directly to an end user.

## 3. Immediate strategic decision

The immediate focus is the Engine only.

Do not build yet:

- Mint Console.
- `.claude` Factory generation system.
- Dynamic LLM planning.
- Multi-agent coordination.
- DeepResearch integration.
- Vector/database retrieval features.
- Evaluation/tuning workspace.
- Broad action automation.

These are deferred because each depends on durable execution semantics. Building
them first would make their behavior difficult to recover, inspect, version, or
trust.

The first goal is a static, non-agentic workflow that executes correctly under
failure, restart, duplicate delivery, fan-out/fan-in, retry, timeout, and
cancellation.

## 4. The core Engine principle

Mint must be durable by design, not merely queue-backed.

The intended guarantee is:

```text
At-least-once delivery
  + idempotent Engine state transitions
  + immutable workflow/plan versions
  + durable attempts and events
  + durable scheduling/reconciliation
  + future idempotent action handling
```

Mint should never claim exactly-once execution across workers, queues, networks,
and external systems. Instead, it should make duplicate delivery safe and make
uncertain outcomes visible and reconcilable.

## 5. What the Engine must eventually support

The Engine must provide one canonical execution model for both current static
workflows and future dynamic plans.

```text
Static workflow definition ─┐
                            ├─→ validated immutable execution plan → run
Future planner output ──────┘
```

This model must support:

- Versioned workflows.
- Typed inputs and outputs.
- Sequential steps.
- Routing.
- Fan-out and explicit fan-in joins.
- Named dependency bindings.
- Retry/backoff.
- Timeout and worker lease recovery.
- Cancellation.
- Pause/resume for future approval or input.
- Durable events.
- Durable result/error history.
- Actor, tenant, and scope context.
- Future external-action idempotency.

## 6. Future value once the Engine is proven

Once the Engine is trustworthy, Mint can safely add higher-level capabilities.

### Data-grounded research

Mint can orchestrate authorized private retrieval from the separate backend and
optional public-web research through an adapter such as Alibaba DeepResearch.

### Specialist agents

Researcher, analyst, critic, synthesizer, and action agents can become bounded
executors with typed results and explicit capability policies.

### Dynamic planning

An LLM planner can propose a plan, but the Engine validates it into the same
execution-plan model used by static workflows.

### Mint Console

An optional UI can inspect runs, plans, steps, evidence, retries, costs, logs,
and results through Engine APIs and durable events.

### Mint Factory

The `.claude` system can generate artifacts only after it understands the
Engine's contracts. It should produce manifests and versioned artifacts, not
unrestricted production code from vague prompts.

## 7. Strengths of this vision

### Reusability

The headless Engine can power automations, internal tools, dedicated product
UIs, APIs, and scheduled jobs without being coupled to one chat interface.

### Reliability-first foundation

The architecture treats workers, queues, model providers, and external systems
as failure-prone. Durable state, recovery, idempotency, and reconciliation are
part of the design rather than later patches.

### Clear separation of responsibilities

- The separate backend owns storage, vectors, ingestion, and low-level data
  access.
- Mint owns orchestration and outcome lifecycle.
- Future adapters own external-system translation.
- The Console owns inspection and experimentation, not execution truth.
- The Factory owns development-time generation, not runtime authority.

### Appropriate path to autonomy

Mint can begin with predictable static workflows and later grow into dynamic
agentic planning without replacing the Engine.

### Better security posture

The model is never the authorization authority. It proposes work; the Engine,
capability policy, and external backend enforce what is allowed.

### Better future UI

The Console can be excellent because the Engine will already expose durable
plans, steps, attempts, events, results, and failure reasons.

**(GOOD enough)** The headless-first, Engine-first direction is the strongest
architectural choice for Mint's intended use across several projects.

## 8. Tradeoffs and costs

This direction is not free.

### Slower visible progress

A durable Engine produces fewer flashy demos than a chatbot or UI prototype.
The early work is state machines, transactions, failure tests, and contracts.

### More design before feature building

Workflow versions, plans, joins, leases, outbox dispatch, cancellation, and
idempotency need exact semantics before code is spread across executors.

### Higher initial backend complexity

PostgreSQL state, durable events, outbox dispatch, leases, and reconciliation
are more complex than simply enqueueing a job and waiting for a response.

### Strict boundaries limit apparent autonomy

Agents will initially have fewer capabilities because every capability needs a
typed, governed contract. This is intentional.

### Some abstractions may change

The existing static workflow runner, Redis counters, events, and executor
registry are valuable foundations, but parts may need redesign to meet the final
durability contract.

**(GOOD enough)** These tradeoffs are acceptable because they prevent expensive
rework once agents, data sources, and production actions depend on the Engine.

## 9. Flaws and risks identified so far

### P0 — Product scope was too broad

The original vision included a workflow Engine, agent platform, research system,
Console, Factory, vector-data integration, action system, and evaluation suite.
All are valid long-term directions, but they cannot be built safely at once.

Resolution: Engine-first scope, one static proof workflow, then expansion.

### P0 — Static workflows and dynamic plans were not unified

Without a canonical execution-plan model, Mint could accidentally develop two
orchestration engines with incompatible recovery and event behavior.

Resolution: both static workflows and future planner output become validated,
immutable execution plans.

### P0 — Authorization ownership was ambiguous

Mint and the separate data backend both need to enforce different policy layers.
If neither is authoritative for its layer, cross-tenant or over-privileged access
becomes likely.

Resolution: backend enforces data authorization; Mint enforces capability and
workflow policy; neither relies on prompt instructions for security.

### P0 — Evidence was initially a presentation feature

If provenance is not preserved from source/tool output through every step,
citations become decorative rather than trustworthy.

Resolution: future result envelopes reserve evidence references from the Engine
layer onward.

### P0 — Generated systems were too trusted

The Factory could not safely generate arbitrary tools, connections, or workflow
code directly from vague ideation.

Resolution: Factory must first generate validated manifests and artifacts,
follow templates, run tests, request review, and use explicit promotion.

### P0 — Future external writes need a durable action model

Retries and crashes can duplicate external effects if write actions are treated
as ordinary tools.

Resolution: reserve an action-intent ledger, idempotency key, external operation
identifier, and reconciliation state before writes are introduced.

### P1 — Current coordination is not the final durability model

The existing implementation uses Redis for event sequencing and join-related
coordination, while PostgreSQL is intended as durable truth. This is useful, but
it leaves transaction/order/recovery questions that a final Engine must answer.

Resolution: durable state transitions, durable event sequence, and outbox work
dispatch should be designed together.

### P1 — Fan-in semantics are underspecified

A simple pending counter does not express whether a join requires all success,
all terminal outcomes, any success, or a quorum.

Resolution: begin with explicit `all_success` and `all_terminal` policies.

### P1 — Session memory cannot become all state

Conversation context, run state, plan state, evidence, user preferences, and
organizational knowledge have different retention and authority rules.

Resolution: Engine state remains separate from future memory systems.

### P1 — Console controls could become hidden production controls

Toggles for agents or research are useful in testing but dangerous if they can
silently change policy or active production artifacts.

Resolution: Console runs versioned experiments and promotion proposals; it does
not mutate active Engine definitions or security policy invisibly.

### P1 — More agents may worsen a result

Agents can duplicate work, share the same blind spots, create false confidence,
and increase cost/latency.

Resolution: future agents are added only when they improve a measurable failure
mode or isolate an authority boundary.

### P1 — Authentication is not yet production-ready

The current bearer-token placeholder and local ownership defaults are not enough
for private data, Console admin, or multi-tenant applications.

Resolution: actor/tenant/scope context and API authorization are Engine baseline
work before non-local production use.

### P2 — Research providers may not fit enterprise semantics

Alibaba DeepResearch is useful for public research but has different source,
cost, latency, and evidence assumptions from private organizational data.

Resolution: integrate it later through a normalized research-adapter contract.

## 10. What success looks like

The Engine milestone is successful when a static workflow can be submitted and
reliably reach one explicit terminal outcome:

```text
completed
failed
cancelled
waiting
```

and Mint can explain:

- Which immutable workflow/plan version ran.
- Which steps and attempts ran.
- What succeeded, failed, retried, timed out, or was cancelled.
- Why the final outcome was reached.
- What can safely be resumed or reconciled.

This proof must survive worker restart, duplicate delivery, lost dispatch,
fan-out/fan-in, retry exhaustion, and cancellation.

## 11. The build sequence

```text
Engine contracts
  → durable state model
  → transactional events/outbox
  → worker leases and recovery
  → graph execution and joins
  → failure/cancellation behavior
  → security context
  → real-worker failure tests
  → first static workflow
  → typed tools/adapters
  → research/data workflows
  → dynamic plans/agents
  → Factory
  → Console
```

This sequence is intentional. A later layer must not become a prerequisite for
validating an earlier layer.

## 12. Final outlook

Mint can become a powerful platform, but only if it earns trust at the Engine
layer first.

The future value is not “many agents” or “a chat UI.” It is the ability for
applications and automations to delegate complex work to a system that is:

- Durable.
- Inspectable.
- Versioned.
- Recoverable.
- Policy-aware.
- Evidence-ready.
- Safe under failure.
- Independent of any one UI or model provider.

The Engine foundation is therefore not a preliminary task. It is the central
product investment that makes every future Mint capability credible.
