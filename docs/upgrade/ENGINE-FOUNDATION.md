# Mint Engine Foundation — Final Ideation Plan

> Status: Authoritative engine-direction document. This document defines the
> contracts and durability guarantees that must exist before Mint builds the
> Factory, Console, dynamic AI planning, public research, vector retrieval, or
> production action workflows.

> Relationship to `IDEATION.md`: `IDEATION.md` remains the broad product
> vision. This document narrows the immediate work to the one thing all future
> capabilities depend on: a headless, durable workflow execution engine.

## 1. The decision

Mint will first become a robust, headless execution Engine.

It must accept a versioned workflow and input, execute it correctly across
workers and restarts, persist the meaningful state of that execution, and return
a structured durable outcome.

The Engine is not yet:

- A ChatGPT-like UI.
- A visual workflow builder.
- A dynamic agent planner.
- A vector database or document-ingestion system.
- A public-web research system.
- A multi-agent system.
- A prompt-tuning system.
- A code-generation Factory.
- A broad admin platform.

Those systems may be built later. They must consume the Engine's stable
contracts, not shape the Engine prematurely.

**(GOOD enough)** This is the correct scope. A reliable Engine is the product
foundation; every later capability becomes fragile if it is built first.

## 2. The Engine promise

The Engine's promise is intentionally precise:

> Given a versioned workflow, a validated input, and an authorized execution
> context, Mint will durably execute the workflow or durably report why it did
> not complete. It will recover from process/worker failure, prevent duplicate
> Engine state transitions, and provide enough recorded state to inspect,
> resume, retry, cancel, or reconcile the execution safely.

The Engine does **not** promise global exactly-once execution. That promise is
not realistic across queues, processes, networks, and future external systems.

The actual guarantee should be:

```text
At-least-once delivery
  + idempotent Engine transitions
  + deterministic scheduling identity
  + explicit attempt records
  + idempotent external actions when later supported
  + durable reconciliation
```

The Engine must never present an incomplete or unknown outcome as success.

## 3. The first proof of correctness

The first complete vertical slice is deliberately non-agentic:

```text
Submit a static versioned workflow
  → validate it
  → create a durable run and execution plan
  → execute typed test/guard/noop executors
  → persist every state transition
  → survive a worker crash
  → recover the unfinished work
  → return a durable terminal result
  → expose a replayable event history
```

The first proof must cover a linear path, a router path, and a fan-out/fan-in
path. It must not call an LLM, external API, vector database, or UI.

This prevents model/provider behavior from hiding Engine flaws.

## 4. Architectural boundaries

```text
Caller / API / schedule / service
              │
              ▼
        Mint Engine API
              │
              ▼
     Durable run + plan store
              │
              ▼
    Scheduler / work dispatcher
              │
              ▼
       Worker / executor host
              │
              ▼
     Typed executor result/error
              │
              ▼
 Durable transition + durable event/outbox
```

### Mint Engine owns

- Workflow validation.
- Workflow-version resolution.
- Execution-plan creation.
- Run, step, attempt, and event state.
- Scheduling decisions.
- Retry, timeout, lease, and cancellation semantics.
- Fan-out/fan-in semantics.
- Durable recovery and reconciliation.
- Typed executor interface.
- Policy/context propagation.
- Structured result/error persistence.

### Executors own

- Validating their own typed input.
- Doing one bounded unit of work.
- Returning typed success or typed expected failure.
- Respecting timeout and cancellation signals.
- Never directly modifying run/step lifecycle state.

### The queue owns

- Delivery and worker distribution.
- Not the source of truth for a run.
- Not final proof that work was completed.

### PostgreSQL owns

- Durable truth for workflow versions, runs, plans, steps, attempts, events,
  action intents, and terminal outcomes.

### Redis may own

- Cache.
- Queue transport.
- Ephemeral pub/sub.
- Locks/leases only when their durable implications are recorded elsewhere.

### Deferred systems own nothing yet

- The Console will read Engine contracts; it will not own execution state.
- The Factory will generate versioned Engine artifacts; it will not bypass
  Engine validation.
- Research/data adapters will provide typed capabilities; they will not redefine
  Engine lifecycle semantics.

## 5. Non-negotiable invariants

These are the rules every future change, generator, and executor must preserve.

1. Every run has a durable, unique identity.
2. Every run references an immutable workflow version and definition hash.
3. Every run references an immutable execution-plan version.
4. Every step has an explicit status and attempt history.
5. A duplicate delivery cannot duplicate a durable state transition.
6. A terminal run cannot become non-terminal.
7. A terminal step cannot be reopened by stale delivery.
8. Every expected executor failure is typed and classifies retryability.
9. Every result is schema-validated before it is persisted as completed output.
10. Queue state is never the sole evidence that a run completed.
11. Live events are never the sole evidence that a run completed.
12. A crash cannot silently lose a step that the durable plan requires.
13. A cancelled run schedules no new steps.
14. A retry has a stable identity and a recorded attempt number.
15. A timed-out or abandoned attempt is reconciled explicitly.
16. A fan-in step begins only when its declared join condition is satisfied.
17. Every executor receives the actor/tenant/scope context needed for future
    authorization even if the first workflows use only local development values.
18. Secrets are not stored in ordinary run inputs, outputs, events, or logs.
19. Any future write action must have an idempotency/reconciliation model.
20. The Engine remains usable without the Console, Factory, or an LLM.

## 6. Canonical object model

The Engine must use a consistent vocabulary and separate definitions from
instances.

| Object | Meaning | Immutable? | Owner |
| --- | --- | --- | --- |
| WorkflowDefinition | Authored graph and metadata | Yes, once versioned | Artifact registry |
| WorkflowVersion | Immutable version/hash of a definition | Yes | Artifact registry |
| ExecutionPlan | Fully resolved graph used by a single run | Yes after creation | Engine |
| Run | One durable execution of a plan | No, state transitions only | Engine |
| StepDefinition | A declared unit in a workflow/plan | Yes | Plan |
| StepRun | One durable execution state for a planned step | No, state transitions only | Engine |
| StepAttempt | One lease/attempt to execute a StepRun | Append-only | Engine |
| Executor | Code that performs a step kind | Versioned | Registry |
| Result | Typed successful executor output | Yes | Executor/Engine |
| ExecutorError | Typed expected executor failure | Yes | Executor/Engine |
| Event | Durable record of a state-relevant occurrence | Append-only | Engine |
| OutboxItem | Durable instruction to publish/dispatch work | Append-only/stateful | Engine |
| ActionIntent | Reserved model for future external writes | State transitions only | Engine |

### Critical distinction: workflow versus plan

A workflow is an authored reusable definition.

A plan is what the Engine actually executes for one run.

For the first Engine release, a static workflow compiles directly into a plan.
Later, a dynamic planner may also create a plan, but it must pass the same
validator and run through the same Engine.

```text
Static WorkflowDefinition ─┐
                           ├─→ validated immutable ExecutionPlan → Run
Future Planner Output ─────┘
```

This is the key design choice that avoids two orchestration engines.

## 7. Workflow and plan contract

Every workflow definition must contain:

- Stable workflow ID.
- Immutable version or content hash.
- Entry step(s).
- Named step definitions.
- Step kind/executor identity and version.
- Typed input contract.
- Typed output contract.
- Edges and routing conditions.
- Join policy for steps with multiple dependencies.
- Retry/timeout defaults.
- Cancellation policy.
- Output-selection policy.
- Owner and environment metadata.

Every resolved execution plan must additionally contain:

- Resolved workflow version/hash.
- Resolved executor versions.
- Resolved configuration, with secrets replaced by secure references.
- Concrete step IDs.
- Dependency graph.
- Join policies.
- Initial input bindings.
- Policy context.
- Plan limits.

### Plan validation rules

The Engine must reject a plan when:

- IDs are duplicated.
- An entry step does not exist.
- An edge references a missing step.
- A required dependency is impossible.
- A cycle exists without an explicit bounded loop construct.
- A join policy is missing for multiple dependencies.
- An executor is unregistered or version-incompatible.
- Input bindings cannot satisfy the target schema.
- A timeout/retry policy is invalid.
- A workflow version is mutable or unresolved.

**(GOOD enough)** The current static graph concept is a useful start.

**(IMPROVABLE)** The current workflow schema must grow from `{ id, entry, nodes,
edges }` into a versioned contract with joins, executor versions, output policy,
and immutable run binding.

## 8. Input and output propagation

`prevOutput` is acceptable only for a strictly linear workflow. It becomes
ambiguous at fan-in.

The Engine should model step input as named bindings:

```text
runInput:         original validated workflow input
dependencies:     map of declared upstream step outputs by step ID/alias
context:          run/actor/tenant/scope metadata
configuration:    resolved non-secret configuration
```

Example:

```text
Step: synthesizeReport

dependencies:
  privateResearch: output of privateResearch step
  publicResearch:  output of publicResearch step
  calculation:     output of calculateTrend step
```

The binding itself must be validated before the executor begins. An executor
must never guess which upstream output it received.

### Result semantics

Each successful step output must be:

- Schema-valid.
- Persistable without secrets.
- Versioned by output schema.
- Marked complete only after durable persistence.

The Engine should reserve a result envelope for future evidence/action metadata:

```text
data
metadata
evidenceRefs
warnings
partial
```

The first Engine can use empty evidence references, but the envelope prevents a
future research system from changing every executor contract.

## 9. State machines

State transitions must be explicit, legal, idempotent, and auditable.

### Run states

```text
created
  → queued
  → running
  → waiting        (future approval/input pause)
  → completed
  → failed
  → cancelled
```

Rules:

- `completed`, `failed`, and `cancelled` are terminal.
- `waiting` resumes only through an explicit resume transition.
- No state may silently skip directly to `completed` without all required plan
  completion conditions being satisfied.
- A terminal transition writes terminal output/error and terminal timestamp in
  the same durable transaction.

### Step states

```text
pending
  → ready
  → leased
  → running
  → completed
  → failed
  → skipped
  → cancelled
```

Rules:

- `ready` means all declared dependencies and join conditions are met.
- `leased` means exactly one worker attempt currently owns the right to start.
- `running` means the worker has acknowledged execution.
- `completed`, `failed`, `skipped`, and `cancelled` are terminal for the step.
- A stale attempt may not change a step after a newer attempt owns it.

### Attempt states

```text
created → leased → running → succeeded | failed | timed_out | abandoned | cancelled
```

Attempt history is append-only. A retry creates a new attempt; it does not
overwrite the evidence of the previous attempt.

## 10. Scheduling, leases, and worker ownership

The queue delivers work. The durable database decides whether a worker may act
on that work.

### Required lease semantics

When a worker receives a job:

1. It attempts an atomic durable lease claim for the target step and attempt.
2. The claim includes a lease owner, lease ID, lease expiry, attempt number, and
   workflow/plan version.
3. If the claim fails, the delivery is stale/duplicate and does no work.
4. The worker starts the executor only after a successful claim.
5. The worker renews its lease/heartbeat during long work.
6. Completion/failure transitions require the active lease ID.
7. A reconciler may reclaim an expired lease by creating a new attempt.

This protects against a worker that pauses, is partitioned, dies, or resumes
after another worker has recovered the step.

### Backpressure and fairness

The Engine must eventually support:

- Per-workflow concurrency limits.
- Per-tenant concurrency limits.
- Per-run parallelism limits.
- Queue priorities.
- Maximum queued/running work.
- Rate limiting at tool/executor boundaries.

The first implementation may use conservative global limits, but its contracts
must not prevent later per-tenant fairness.

**(IMPROVABLE)** BullMQ retries alone are not enough to define durable worker
ownership, timeout, or stale-attempt behavior.

## 11. Fan-out, fan-in, routing, and completion

These semantics are central and must be specified before implementation.

### Fan-out

A completed step may make several successor steps eligible. Eligibility must be
recorded durably before completion of the parent can cause the run to finish.

### Fan-in

A step with multiple dependencies must declare one join policy:

| Join policy | Meaning |
| --- | --- |
| `all_success` | Start only when every required dependency completed successfully. |
| `all_terminal` | Start after all dependencies are terminal; receive partial/failure information. |
| `any_success` | Start after one dependency succeeds; record which one won. |
| `quorum(n)` | Start after `n` qualifying dependencies succeed. |
| `first_terminal` | Start after the first declared terminal dependency; use only when explicitly safe. |

The first Engine should implement only `all_success` and `all_terminal`. The
other policies remain deferred until their failure and input semantics are fully
tested.

### Routing

Routing must be deterministic and validated. A router may choose only an edge
that exists in the resolved plan. Its decision and the output that supported it
are persisted.

### Run completion

A run completes only when:

- No required non-terminal steps remain.
- No ready/leased/running work remains.
- The final output-selection policy is satisfied.
- No required outbox/action reconciliation remains.

Do not use only a Redis counter as proof of completion.

## 12. Failure, retry, timeout, and cancellation contract

### Error taxonomy

Expected errors must carry:

- Stable error code.
- Human-safe message.
- Machine-readable classification.
- Retryable boolean/reason.
- Suggested retry delay or policy.
- Step/attempt context.
- Safe diagnostic metadata.

Minimum classes:

- `VALIDATION_ERROR`
- `CONFIGURATION_ERROR`
- `POLICY_DENIED`
- `DEPENDENCY_FAILED`
- `PROVIDER_TRANSIENT`
- `TOOL_TRANSIENT`
- `TIMEOUT`
- `CANCELLED`
- `OUTPUT_INVALID`
- `INTERNAL_ERROR`

### Retry rules

- Retry only errors explicitly classified retryable.
- Retry creates a new attempt record.
- Retry policy is bounded by max attempts, time budget, and run deadline.
- Retry after an external side effect requires an action idempotency/reconcile
  check before repeating the side effect.
- Terminal failure records the final error and all prior attempt history.

### Timeout rules

- Each step has a deadline and an execution timeout.
- Each attempt has a lease expiry/heartbeat policy.
- A timeout produces a durable attempt outcome, not merely a queue log.
- The Engine defines whether timeout is retryable per executor/tool policy.

### Cancellation rules

- Cancellation is a durable run transition.
- The scheduler must not create new steps after cancellation.
- Running executors receive a cooperative cancellation signal.
- Queued work is invalidated by the durable run/step state even if the queue
  cannot remove every delivery immediately.
- A cancelled run may return explicitly marked partial results.
- Future actions require a reconciliation state if cancellation races a write.

## 13. Durable persistence and the outbox

### Database is the durable truth

The Engine should persist at least:

- `workflow_versions`
- `execution_plans`
- `runs`
- `step_runs`
- `step_attempts`
- `run_events`
- `outbox_items`
- `action_intents` (reserved now; used later)

The actual names may differ, but the concepts must exist.

### Transactional outbox requirement

Whenever the Engine changes durable state and needs to publish an event or
schedule work, it should write an outbox item in the same database transaction.

```text
Atomic transaction:
  update durable run/step state
  + write durable event
  + write outbox item(s)

Outbox dispatcher:
  reads pending item
  → publishes event and/or enqueues work
  → records dispatch result
```

This removes the dangerous gap where a process dies after a database update but
before queue enqueue or event publish.

The dispatcher must be idempotent because it may deliver an item more than once.

### Event ordering

Events must receive a per-run sequence allocated transactionally in the durable
store. Live pub/sub is a delivery optimization only.

The Console later replays durable events, then subscribes to live delivery. It
must tolerate duplicates and out-of-order delivery by sequence number.

**(IMPROVABLE)** Current Redis-backed event sequencing and Redis-backed join
coordination are useful transitional mechanisms but do not meet the final
durability contract on their own.

## 14. Executor contract

All executor kinds—current nodes, future tools, future agents, and future
adapters—must share one execution contract.

Conceptually:

```text
execute(input, executionContext, configuration)
  → typed Result<output, ExecutorError>
```

The Engine owns:

- Input binding.
- Input/output validation boundary.
- Attempt lifecycle.
- Timeouts and cancellation signals.
- Durable result/error transitions.
- Retries.
- Events.

The executor owns:

- Bounded domain work.
- Validation of domain-specific input/configuration.
- Returning an expected typed error instead of throwing it.
- Respecting context cancellation/deadline.
- Avoiding hidden global dependencies.

### Execution context minimum

Every executor must receive:

- Run ID.
- Step ID.
- Attempt ID and lease ID.
- Workflow/plan version.
- Actor ID.
- Tenant ID.
- Scope ID.
- Request/correlation ID.
- Deadline.
- Cancellation signal.
- Logger with safe structured fields.
- Service interfaces, never raw global singletons.

The Engine must not expose raw secrets in this context.

## 15. Versioning and compatibility

Every run must freeze a version bundle:

```text
workflow definition hash
execution plan hash
executor versions
configuration schema version
input schema version
output schema version
policy version
```

Later additions may include model, prompt, tool, and connection versions, but
the Engine must reserve the bundle now.

Compatibility rules:

- Never mutate an artifact used by an active run.
- New workflow versions create new immutable artifacts.
- Migration of an active run requires an explicit migration operation and audit
  record; it is never implicit.
- An executor change that breaks an old plan must be rejected or served through
  a compatible executor version.

## 16. Security and tenancy baseline

UI and rich admin features are deferred. Security context is not.

Before any non-local caller uses the Engine, it needs:

- Authenticated actor/service identity.
- Tenant ID and scope ID.
- Run ownership.
- Authorization for create/read/cancel/resume operations.
- Service-to-service authentication for workers and future adapters.
- Redacted logs and events.
- Strict separation of secret references from secret values.

The initial Engine may support one local tenant in development, but it must use
the same fields and context shape that a multi-tenant deployment requires.

**(IMPROVABLE)** The current placeholder bearer-token check is not a production
security boundary and should not be treated as one.

## 17. Action ledger reserved for the future

No external write actions are required in the first Engine proof. The Engine
must still reserve the correct abstraction now.

An ActionIntent represents a future external side effect:

```text
action ID
run/step/attempt identity
actor and authorization reference
idempotency key
tool/action type and version
request hash
state
external operation ID
result/error
reconciliation status
timestamps
```

When actions arrive later, a worker must not execute a write outside this model.

This is what makes “cancel,” “retry,” and “recover after crash” meaningful for
external effects.

## 18. Observability without a Console

The Engine must be diagnosable before the Console exists.

Minimum durable and structured observability:

- Run lifecycle events.
- Step and attempt lifecycle events.
- Lease/reclaim events.
- Retry reason and attempt number.
- Routing decisions.
- Join decisions.
- Cancellation/timeout reason.
- Reconciliation actions.
- Workflow/plan/executor version bundle.
- Queue dispatch outcome.
- Terminal result/error summary.

Minimum operational metrics:

- Runs created/completed/failed/cancelled.
- Step attempts/success/failure/retry/timeout.
- Queue/dispatch lag.
- Lease expirations/reclaims.
- Reconciliation count.
- Run duration and step duration.
- Worker capacity/concurrency.

Logs should help diagnose an incident; durable events should reconstruct the
state transition history.

## 19. Engine verification strategy

This is not agent evaluation. It is proof that the execution engine is safe.

### Unit tests

- Workflow/plan validation.
- Legal and illegal state transitions.
- Input binding.
- Join eligibility.
- Retry classification.
- Timeout calculation.
- Cancellation rules.
- Output selection.
- Version compatibility.

### Database/integration tests

- Atomic state + event + outbox writes.
- Lease claiming under concurrency.
- Stale lease reclaim.
- Duplicate transition rejection.
- Durable event sequencing.
- Outbox idempotency.
- Reconciliation from durable state.

### Real-worker end-to-end tests

- Linear workflow completes.
- Router selects exactly one valid path.
- Fan-out/fan-in waits correctly.
- Worker crash before execution is recovered.
- Worker crash after success before dispatch is recovered.
- Duplicate queue delivery does not double-complete or double-dispatch.
- Retryable attempt succeeds later.
- Terminal error fails only the required run/branch policy.
- Timeout/stalled lease is reclaimed safely.
- Cancellation prevents new work.
- Restart replays durable state and reaches the correct terminal outcome.

### Failure injection

The test suite should be able to inject failure at every critical boundary:

```text
before durable transition
after durable transition
before outbox write
after outbox write
before queue dispatch
after queue dispatch
before executor start
during executor work
after executor result
before finalization
```

If a failure point cannot be explained or tested, the Engine is not yet 10/10.

## 20. Implementation phases and exit gates

### Phase A — Freeze contracts

Build:

- Canonical terminology.
- Workflow/plan schemas.
- Run/step/attempt/result/error/event contracts.
- State transition tables.
- Version bundle.

Exit gate:

- Contracts are reviewed and no core state is represented only informally in
  code comments.
- Static workflows compile to validated immutable plans.

### Phase B — Durable data model

Build:

- Versioned workflow storage.
- Plans, runs, steps, attempts, events, and outbox persistence.
- Transactional transition API.

Exit gate:

- A run can be reconstructed solely from PostgreSQL.
- No terminal outcome requires Redis or live events to understand.

### Phase C — Dispatcher and lease ownership

Build:

- Outbox dispatcher.
- Queue dispatch identity.
- Durable lease claim/renew/reclaim.
- Worker attempt lifecycle.

Exit gate:

- Duplicate queue delivery and stale workers cannot perform duplicate durable
  work.
- A crash between state change and queue publish is recovered.

### Phase D — Core graph execution

Build:

- Linear execution.
- Router execution.
- Fan-out and `all_success`/`all_terminal` joins.
- Named dependency bindings.
- Final output policy.

Exit gate:

- Real-worker tests pass for every graph mode.
- Completion cannot occur before declared required steps are terminal.

### Phase E — Failure controls

Build:

- Typed error taxonomy.
- Retry/backoff policy.
- Timeout/deadline handling.
- Cancellation.
- Reconciliation.

Exit gate:

- Failure-injection tests cover the critical transaction/dispatch/execution
  boundaries.
- Every terminal result is completed, failed, cancelled, or explicitly waiting;
  there are no unexplained abandoned runs.

### Phase F — Security and production readiness

Build:

- Real actor/tenant/scope propagation.
- API authorization.
- Redaction.
- Run ownership checks.
- Operational metrics and alerts.

Exit gate:

- An unauthorized caller cannot create, inspect, cancel, or resume another
  actor's run.
- Sensitive fields do not appear in ordinary logs/events.

### Phase G — First real static workflow

Build:

- One non-agentic production-like workflow using the Engine contracts.
- No LLM dependency required.

Exit gate:

- The workflow is reliable under restart, retry, cancellation, and fan-out
  tests.
- It proves the Engine is usable by a real dedicated application or automation.

Only after Phase G may Mint add typed external tools, data adapters, agent
reasoning, dynamic plans, the Factory, or the Console.

## 21. Deferred decisions

The following are intentionally deferred, but the Engine must leave clean seams
for them:

| Deferred capability | Required Engine seam |
| --- | --- |
| Dynamic planning | Planner output validates into `ExecutionPlan`. |
| LLM agents | Executor contract and version bundle. |
| Vector/data backend | Typed tool/adapters and actor/tenant context. |
| Public research | Typed external provider executor and evidence envelope. |
| Console | Durable run/event/result APIs. |
| Factory | Artifact schema, versioning, validation, and promotion path. |
| External writes | ActionIntent ledger and idempotency model. |
| Evaluation | Version bundle, replayable traces, and deterministic test hooks. |

**(GOOD enough)** Deferring these systems is correct. Their Engine seams must be
designed now, but their implementations must not delay the durable core.

## 22. Decisions still requiring an explicit choice

These are the only Engine decisions that should remain `UNSURE` before Phase A
begins:

1. PostgreSQL outbox dispatcher versus a durable database work queue as the
   primary scheduling model.
2. Whether execution-plan definitions live only in code/Git initially or are
   persisted as versioned database artifacts at run creation.
3. Lease implementation details: database lease rows, conditional fields, or a
   separate lock service.
4. Initial workflow output-selection policy for graphs with multiple leaves.
5. Whether `all_terminal` joins are included in the first graph release or
   deferred after `all_success` is proven.
6. Exact auth provider/service identity model for non-local environments.

For every decision, record:

- Chosen option.
- Why it was chosen.
- Rejected options.
- Consequences.
- Migration path.

No AI coding agent should silently choose one of these on its own.

## 23. What “10/10 durable Engine” means

The Engine is ready for later Mint layers when all of the following are true:

- It has one canonical execution-plan model.
- Every run has immutable version bindings.
- All meaningful lifecycle state is durable.
- A queue, worker, or process failure cannot silently lose required work.
- Duplicate delivery cannot duplicate a state transition.
- Future external side effects have a reserved idempotency model.
- Fan-out, fan-in, routing, retry, timeout, cancellation, and recovery have
  tested semantics.
- Executors are bounded and typed.
- Context/tenancy/security fields are present from the start.
- Event history is replayable and ordered from durable storage.
- The API is usable by automation and dedicated applications without a UI.
- Real-worker, crash, concurrency, and failure-injection tests pass.

At that point, Mint will have a foundation worth building agents on.

## 24. Final rule for future work

When a later feature proposes a shortcut, ask:

> Does this preserve the Engine's durable plan, version, state transition,
> idempotency, policy, and observability guarantees?

If the answer is unclear, the feature does not enter the Engine until its
contract is made explicit.
