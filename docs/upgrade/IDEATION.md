# Mint AI — Product Ideation and Future Direction

> Status: Ideation only. This document describes the product direction, mental model, future use cases, architectural intent, and open questions. It is not an implementation specification.

## 1. Executive vision

Mint should evolve from a graph-based LLM workflow runner into an interactive, explainable agentic work platform.

> Mint turns an ambiguous human goal into a transparent, evidence-backed, multi-step workflow across connected data sources, specialist agents, and approved actions.

The user should be able to describe an idea or business goal in natural language. Mint should then help design, build, run, inspect, improve, and reuse the resulting agent system.

Mint has three complementary layers:

```text
Mint Factory (.claude)
  Turns an idea into connections, tools, agents, workflows, tests, and documentation.

Mint Engine
  Executes those connections, tools, agents, workflows, plans, approvals, and actions.

Mint Console
  Optional ChatGPT-like testing, admin, observability, evaluation, and tuning UI.
```

The long-term experience is:

```text
User goal
  → Mint understands the goal
  → Mint proposes a plan
  → Mint selects connected sources and capabilities
  → Specialist agents research and analyze
  → A critic validates the result
  → Mint produces evidence-backed output
  → Human approves important actions
  → Mint executes and records the outcome
  → The successful pattern becomes reusable
```

## 2. What Mint is today

The current project is a TypeScript backend for graph-based AI workflow orchestration.

Current strengths:

- Fastify API.
- BullMQ and Redis queues.
- Separate API and worker processes.
- PostgreSQL/Kysely durable run state.
- Run, node, and event persistence.
- Reconciliation for orphaned queued/running work.
- Static workflow registry.
- Node executor registry.
- LLM reasoning node.
- Tool-calling loop with a bounded number of iterations.
- Session memory and summaries.
- SSE event streaming.
- Structured output validation with Zod.
- Result-based executor errors.
- DeepSeek, OpenAI, and Anthropic model adapters.
- Router node for predefined branching.
- API-call tool for external HTTP services.

Current workflows include:

- `joker.chatbot`
- `deepseek.reasoning`
- `momo.salesbot`
- `business.onboarding`

Important current implementation locations:

- `src/apps/api/` — HTTP API.
- `src/apps/worker/` — worker process.
- `src/orchestrator/` — queue, runner, worker, and reconciler.
- `src/executors/nodes/` — node implementations.
- `src/executors/tools/` — callable tools.
- `src/workflows/` — statically registered workflows.
- `src/db/` — PostgreSQL schema and migrations.
- `src/shared/executor-context/` — dependency injection boundary.
- `.claude/` — current development helpers, agents, skills, and project guidance.

Current assessment:

- General workflow engine: **6.5/10 (IMPROVABLE)**.
- LLM/tool-calling agent runtime: **6/10 (IMPROVABLE)**.
- Fit for attached databases and vector retrieval: **2/10 (IMPROVABLE)**.
- Fit for vector/RAG functionality itself: **1/10 (IMPROVABLE)**.
- Fit for dynamic agentic orchestration: **3/10 (IMPROVABLE)**.
- Overall fit for the future target: **4/10 today (IMPROVABLE)**.

The current system is a useful durable execution foundation, but it is not yet a complete research, data-grounded, dynamic-agent platform.

## 3. What Mint should become

Mint should answer a different question from the current system.

Current system question:

> Which predefined nodes should execute?

Future system question:

> What is the user trying to accomplish, and what is the safest and most effective way to accomplish it?

Mint should combine:

1. Conversational interaction.
2. Goal-level understanding.
3. Dynamic planning.
4. Public research.
5. Private organizational data access.
6. Structured database analysis.
7. Specialist-agent delegation.
8. Evidence and citations.
9. Verification and criticism.
10. Human approval.
11. External actions.
12. Durable execution and recovery.
13. Agent evaluation and improvement.

The strongest product identity is:

> A conversational operating system for intelligent work, where users describe goals and specialized agents investigate, reason, coordinate, and act across connected organizational knowledge—with evidence, permissions, control, and continuous improvement.

## 4. The data/backend boundary

A separate backend developer will own the databases and vector databases and provide a connection layer/API. Mint should not rebuild that infrastructure.

The separate backend should own:

- Database creation and lifecycle.
- File/document ingestion.
- Parsing and chunking.
- Embedding generation.
- Vector storage.
- Database credentials.
- Low-level SQL/vector queries.
- Object storage, if applicable.
- Data-source permissions, ideally centrally enforced.
- Data freshness and indexing.

Mint should own:

- Calling the backend through a typed integration layer.
- Selecting which capabilities are needed.
- Propagating user, tenant, and authorization context.
- Combining results across sources.
- Passing retrieved evidence to agents.
- Citation and source tracking.
- Planning and delegation.
- Retry, timeout, budget, and cancellation policies.
- Human approval.
- Durable orchestration traces.
- Final synthesis and user experience.

Preferred conceptual boundary:

```text
Mint
  → governed data-access API
      → documents / relational databases / vector databases / object storage
```

Avoid exposing raw database credentials to Mint unless there is a strong reason. Prefer domain-level capabilities such as:

- `search_internal_documents`
- `query_customer_data`
- `lookup_company_policy`
- `compare_internal_records`
- `get_sales_trend`

**(GOOD enough)** The separation between a data backend and an orchestration frontend is a strong architectural boundary.

**(IMPROVABLE)** The connection contract must eventually define identity, tenant scope, source selection, permissions, citations, error semantics, freshness, limits, and API versioning.

**(UNSURE)** It is not yet decided whether the separate backend or Mint should own the final authorization decision. The safest default is: the backend enforces data access, while Mint also applies capability-level policy.

## 5. Mint Console: optional testing, admin, and tuning UI

Mint should have an optional Console connected to the headless Engine. The Console
is not required for production execution and is not an interactive drag-and-drop
workflow builder. It is a testing, viewing, administration, observability, and
optimization surface inspired by the useful operational parts of tools such as
n8n, with a ChatGPT-like interaction model for test runs.

The interface should allow a user to write:

> Research competitors, compare them with our internal product data, and prepare recommendations.

Mint should present the proposed capabilities and plan before or while execution begins:

```text
Research:          On
Internal data:     On
Database analysis: On
Agentic planning:  On
Verification:      On
External actions:  Approval required
```

The UI should have two layers.

### Chat/test mode

For testers, developers, and operators:

- Chat input.
- Research on/off.
- Internal knowledge on/off.
- Analysis mode.
- Verification mode.
- Action approval.
- Evidence panel.
- Progress trace.

### Admin and evaluation mode

For advanced users and developers:

- View the generated plan and read-only workflow graph.
- Inspect agents, tools, connections, and policies.
- Toggle approved capabilities for a test run.
- Compare model, prompt, tool, and workflow versions.
- Inspect logs, metrics, costs, tokens, retries, and latency.
- Replay runs and retry individual safe steps.
- Create evaluation cases from real runs.
- Review citations, evidence, and output quality.
- Save successful configurations as versioned artifacts.

The Console must not become a second source of truth for workflow definitions.
Workflow and agent definitions remain versioned Engine artifacts generated or
changed through the code/.claude workflow. The Console may propose or stage
changes, but production changes require an explicit version, review, and
promotion step.

The user should not need to understand graph theory in simple mode. Complexity should remain available but not mandatory.

**(GOOD enough)** A ChatGPT-like testing surface plus an n8n-like run/observability
console is a strong product surface because it makes the orchestration system
easy to understand without coupling production workflows to a UI.

**(IMPROVABLE)** The controls should represent meaningful capabilities and modes, not expose dozens of low-level internal switches.

**(GOOD enough)** The Console should be a tester/viewer/admin surface, not an
interactive workflow builder. This keeps source control and the .claude Factory
as the authoritative generation path.

**(UNSURE)** The exact promotion flow from a Console experiment to a versioned
Engine artifact still needs definition.

## 6. Product primitives

Mint should reason in terms of capabilities rather than files or isolated code modules.

### Goals

The human’s desired outcome:

- Investigate an issue.
- Answer a question.
- Produce a report.
- Compare options.
- Make a recommendation.
- Complete onboarding.
- Take an approved action.

### Sources

Connected information systems:

- Internal vector databases.
- Relational databases.
- APIs.
- Documents.
- Public web search.
- Business tools.
- Existing workflow systems.

### Capabilities

Things Mint can do:

- Search documents.
- Query business data.
- Browse the public web.
- Calculate metrics.
- Compare records.
- Summarize evidence.
- Classify information.
- Generate reports.
- Create tickets.
- Send messages.
- Request approval.

### Agents

Specialists with narrow roles and controlled capabilities:

- Researcher.
- Database analyst.
- Document analyst.
- Compliance reviewer.
- Financial analyst.
- Critic.
- Report writer.
- Action executor.

### Plans

Dynamic task graphs supporting:

- Sequential steps.
- Parallel steps.
- Dependencies.
- Conditional branches.
- Replanning.
- Human approval.
- Retry and recovery.
- Child agents.

### Evidence

Information supporting a conclusion:

- Source.
- Timestamp.
- Relevant passage or record.
- Query summary.
- Confidence.
- Conflicting evidence.
- Public/private classification.

### Actions

Changes to external systems:

- Update a CRM.
- Create a support ticket.
- Send an email.
- Create a task.
- Change a database record.
- Generate and publish a document.

Research and action should always be governed separately.

## 7. The research agent concept

The research agent should not simply search and summarize. It should perform structured investigation.

Conceptual research cycle:

```text
Question
  → Decompose
  → Search
  → Retrieve
  → Compare
  → Check source quality
  → Identify gaps
  → Search again
  → Synthesize
  → Cite
```

It should be able to use:

- Public internet sources.
- Private vector databases.
- Structured databases.
- Attached documents.
- APIs.
- Previous workflow results.

The output should be a research package:

```text
Research question
Search/research plan
Sources visited
Key findings
Conflicting evidence
Confidence levels
Citations
Open questions
```

## 8. Alibaba-NLP/DeepResearch

Alibaba-NLP/DeepResearch can be used as a public-web research specialist inside Mint.

Repository: https://github.com/Alibaba-NLP/DeepResearch

The project is designed for long-horizon information-seeking. Its repository describes ReAct and iterative “Heavy” research modes, a 30B total / 3B activated Tongyi DeepResearch model with 128K context, and tooling related to web search, page reading, file parsing, retrieval, calculator, and sandbox execution.

DeepResearch should not become the central brain of Mint. It should be one specialist in a larger system.

Recommended conceptual model:

```text
Mint planner
  ├─ Public web researcher → Alibaba DeepResearch
  ├─ Private-data researcher → separate backend
  ├─ Database analyst → governed internal data capability
  ├─ Critic → challenges evidence and conclusions
  └─ Synthesizer → produces final answer/report
```

DeepResearch is best for:

- Competitor research.
- Current regulations and public policy.
- Market trends.
- Public company research.
- Multi-source web investigation.
- Public evidence collection.

It is not automatically responsible for:

- Company-specific permissions.
- Private database access.
- Business schema understanding.
- Safe SQL generation.
- Human approval.
- External business actions.
- Durable enterprise workflow state.

The best research modes are:

### Public research

Only web sources are used.

### Private research

Only internal databases, documents, and vector stores are used.

### Combined research

Public and private evidence are explicitly separated and compared.

Combined research is likely the strongest product differentiator.

**(GOOD enough)** Using DeepResearch as an external research specialist avoids rebuilding a sophisticated web-research capability.

**(IMPROVABLE)** Mint needs a clear adapter boundary so DeepResearch can be replaced, upgraded, or supplemented with other research agents.

**(UNSURE)** The best deployment shape—separate service, worker, or model/API integration—should be decided after validating actual performance and operational cost.

## 9. Dynamic orchestration

Dynamic does not mean uncontrolled.

Mint should dynamically decide:

- Which agents are needed.
- Which sources are relevant.
- Which tasks can run in parallel.
- When evidence is sufficient.
- When more research is required.
- When to ask the user.
- When approval is necessary.

It should not dynamically:

- Invent arbitrary executable code.
- Access unknown databases.
- Expose credentials.
- Perform unrestricted writes.
- Grant itself permissions.

Core principle:

> The agent may choose how to accomplish a goal, but only from capabilities that the platform has explicitly approved.

Example dynamic plan:

```text
Goal: Investigate customer churn

1. Retrieve retention trends
2. Retrieve support complaints
3. Search product-change documents
4. Run public market research if requested
5. Compare evidence
6. Ask critic to challenge findings
7. Produce report
8. Ask for approval
9. Create outreach tasks
```

Dynamic plans should support:

- Plan creation.
- Plan validation.
- Independent parallel steps.
- Dependency joins.
- Conditional branches.
- Replanning.
- Step-level retries.
- Partial failure.
- Cancellation.
- Human approval.
- Token, cost, time, and step budgets.
- Durable child runs.

## 10. The Mint Factory in `.claude`

`.claude` should evolve from a collection of task-specific coding helpers into a development-time capability factory.

The factory’s promise is:

> Give Mint an ideation of what you want, and Mint proposes and builds the connections, tools, agents, workflows, tests, evaluations, and documentation needed to support it.

The factory should be able to analyze an idea such as:

> Build a customer-risk assistant that uses our CRM, support database, product documents, and public research to recommend outreach actions.

Then it should identify:

- Required data sources.
- Required capabilities.
- Required specialist agents.
- Workflow steps.
- Permissions.
- Approval points.
- Test cases.
- Evaluation criteria.
- Missing decisions.

Conceptual generation pipeline:

```text
User ideation
  ↓
Intent and domain analysis
  ↓
Requirements clarification
  ↓
Data-source discovery
  ↓
Capability design
  ↓
Connection generation
  ↓
Tool generation
  ↓
Agent generation
  ↓
Workflow generation
  ↓
Security/policy review
  ↓
Test and evaluation generation
  ↓
Human approval
  ↓
Install into Mint Engine
```

The factory should generate a complete capability package, not only source code:

```text
Connection
Tools
Agent definitions
Workflow
Schemas
Permissions
Tests
Evaluation cases
Documentation
Observability metadata
```

### Conceptual `.claude` areas

```text
.claude/
├── architecture/
│   ├── system-principles.md
│   ├── capability-model.md
│   ├── security-model.md
│   └── artifact-contracts.md
│
├── agents/
│   ├── mint-architect/
│   ├── ideation-analyst/
│   ├── connection-builder/
│   ├── tool-builder/
│   ├── agent-builder/
│   ├── workflow-builder/
│   ├── evaluator/
│   └── security-reviewer/
│
├── skills/
│   ├── analyze-idea/
│   ├── design-connection/
│   ├── create-tool/
│   ├── create-agent/
│   ├── create-workflow/
│   ├── create-evaluation/
│   └── review-capability/
│
├── templates/
│   ├── connection/
│   ├── tool/
│   ├── agent/
│   ├── workflow/
│   ├── test/
│   └── evaluation/
│
├── catalogs/
│   ├── available-connections/
│   ├── available-tools/
│   ├── available-agents/
│   └── available-workflows/
│
└── policies/
    ├── approval-rules.md
    ├── data-access-rules.md
    ├── tool-safety-rules.md
    └── generation-rules.md
```

The factory should reason in terms of capabilities, not files.

Example capability:

```text
Capability: Search customer support history

Requires:
  Support database connection

Produces:
  CustomerIssueSummary

Allowed for:
  Support analyst agent
  Customer-risk workflow

Risk:
  Read-only, sensitive customer data
```

From this, the factory can generate:

- Connection requirements.
- Typed tool.
- Agent permission.
- Workflow step.
- Tests.
- Documentation.
- Observability events.

## 11. Connection generation

Given API documentation, an OpenAPI contract, database capability description, or backend documentation, the connection builder should identify:

- Authentication method.
- Available resources.
- Read and write operations.
- Input/output schemas.
- Rate limits.
- Error behavior.
- Data sensitivity.
- Tenant/user scope.
- Retryability.
- Required approvals.

Prefer domain-level tools:

```text
Good:
  getCustomerRetentionTrend

Risky:
  executeArbitrarySQL
```

Generic tools may exist for advanced workflows, but ordinary agents should use constrained tools.

## 12. Tool generation

Each generated tool should include:

- Name.
- Purpose.
- Input schema.
- Output schema.
- Backend mapping.
- Permission requirements.
- Timeout policy.
- Retry policy.
- Data sensitivity classification.
- Example calls.
- Unit tests.
- Failure cases.
- Safe-use description.
- Explicit non-use description.

Every tool should explain:

- What it does.
- What it can access.
- What it cannot access.
- When an agent should use it.
- When an agent should not use it.

## 13. Agent generation

Agents should be role-specific rather than generic.

Example:

```text
Customer Churn Analyst

Purpose:
  Identify likely causes of customer churn.

Allowed capabilities:
  - Search customer data
  - Search support history
  - Query retention metrics
  - Search internal product documents

Forbidden capabilities:
  - Send emails
  - Modify customer records
  - Delete data

Output:
  - Findings
  - Supporting evidence
  - Confidence
  - Open questions
  - Recommended next steps
```

Generated agents should have:

- Role.
- Objective.
- Allowed tools.
- Forbidden tools.
- Input schema.
- Output schema.
- Evidence requirements.
- Escalation rules.
- Budget and time limits.
- Evaluation criteria.

## 14. Workflow generation

The workflow builder should convert an idea into a plan and then into an executable workflow.

The generated workflow should support:

- Conditional steps.
- Parallel branches.
- Dynamic step creation.
- Human approval.
- Agent delegation.
- Replanning.
- Partial failure.
- Resume and retry.
- Final evidence synthesis.

Static workflows should remain available for predictable, repeatable processes. Dynamic plans should be used for ambiguous research and analysis tasks.

## 15. Clarification and uncertainty

The factory should not blindly generate from incomplete ideas.

For “Build me a sales assistant,” it should identify questions such as:

- Which customer data source is available?
- Should it only answer questions or also take actions?
- Can it create orders?
- Which users may access customer data?
- Does it need public research?
- What requires approval?
- What counts as a successful answer?

It should ask only high-impact questions and use safe defaults for the rest.

The runtime should also distinguish:

- Directly observed facts.
- Strong conclusions.
- Weak hypotheses.
- Missing evidence.
- Conflicting sources.
- Unsupported assumptions.

A correct agent should be comfortable saying:

> The data supports lower enterprise renewals as the main contributor, but we cannot determine whether this was caused by pricing or product quality because that information is unavailable.

## 16. Verification and criticism

Important conclusions should be checked by separate roles or methods:

- Researcher gathers evidence.
- Analyst performs calculations.
- Critic looks for errors and missing context.
- Validator checks source and permission correctness.
- Synthesizer produces the final answer.

The system should ask:

- Did I use the right data?
- Did I calculate this correctly?
- Are sources current?
- Are there contradictory records?
- Does the conclusion follow from the evidence?

This is more valuable than simply adding more agents.

## 17. Permissions, safety, and governance

Security must be part of the product model, not an afterthought.

Required conceptual controls:

- Identity and authentication.
- Tenant and user scope.
- Source-level permissions.
- Agent capability allow-lists.
- Tool-level permissions.
- Read/write separation.
- Approval policies.
- Query limits.
- Token, cost, and time budgets.
- Secret isolation.
- Prompt-injection defenses for retrieved content.
- Audit trails.
- Sensitive-output redaction.
- Data retention and deletion.

Current auth is only a placeholder token check and is not production-grade. This is **(IMPROVABLE)** and should be treated as a prerequisite before private-data agents are trusted.

The factory should be creative in design but conservative in authority. It should never automatically:

- Invent undocumented database access.
- Expose credentials.
- Create unrestricted SQL tools.
- Grant agents permissions.
- Enable writes without approval.
- Install arbitrary dependencies.
- Publish an unreviewed workflow.

## 18. Evaluation and improvement loop

The ChatGPT-like harness should become an agent laboratory.

The core loop is:

```text
Run
  → Observe
  → Correct
  → Rate
  → Save example
  → Compare versions
  → Improve agent
```

Compare runs with different configurations:

```text
Run A:
  Research off
  Private data on
  Critic off

Run B:
  Research on
  Private data on
  Critic on
```

Measure:

- Accuracy.
- Completeness.
- Citation quality.
- Grounding.
- Cost.
- Latency.
- Tool-call efficiency.
- Hallucination rate.
- User satisfaction.
- Permission violations.
- Plan completion rate.

The harness improves prompts, tools, routing, workflows, retrieval strategy, and evaluation data. It does not automatically fine-tune the underlying model. It can, however, generate the high-quality examples needed for eventual model fine-tuning.

## 19. Future use cases Mint should satisfy

### 19.1 Enterprise research analyst

“Research our top competitors and compare them with our product.”

Uses:

- Public web research.
- Internal product documents.
- Sales/customer data.
- Evidence comparison.
- Strategy report generation.

### 19.2 Business intelligence investigation

“Why did revenue decrease last month?”

Uses:

- Sales queries.
- Segmentation.
- Historical comparisons.
- Support data.
- Operational change detection.
- Competing hypothesis testing.

### 19.3 Customer support investigation

“A major customer is reporting repeated failures. Find the likely cause and prepare a response.”

Uses:

- Support tickets.
- Customer history.
- Technical documentation.
- Incident history.
- Similar-case retrieval.
- Draft response and engineering ticket.

### 19.4 Compliance and policy assistant

“Does this process comply with our policies and current regulations?”

Uses:

- Internal policy documents.
- Public regulations.
- Requirement comparison.
- Risk summary.
- Evidence and citations.

### 19.5 Sales/account intelligence

“Prepare a briefing for tomorrow’s customer meeting.”

Uses:

- CRM records.
- Previous conversations.
- Support issues.
- Public customer research.
- Risks, opportunities, and suggested questions.

### 19.6 Document and contract analysis

“Compare these contracts and identify commercial and legal differences.”

Uses:

- Document retrieval.
- Section comparison.
- Obligation extraction.
- Missing-term detection.
- Structured difference report.

### 19.7 Operational onboarding

“Onboard this business using the submitted documents.”

Uses:

- Document extraction.
- Database validation.
- Missing/conflicting field detection.
- Targeted questions.
- Approval before record creation.

### 19.8 Research-to-action workflow

“Find customers at risk of churn and prepare an outreach campaign.”

Uses:

- Customer activity analysis.
- Support and billing history.
- Risk criteria.
- Outreach drafting.
- Human approval.
- Task/campaign creation.

### 19.9 Personal/team knowledge workspace

“What decisions have we made about the payments architecture?”

Uses:

- Meeting notes.
- Technical documents.
- Decision records.
- Timeline reconstruction.
- Unresolved-decision detection.

### 19.10 Multi-agent project manager

“Prepare a launch plan for this product.”

Delegates to:

- Market researcher.
- Product analyst.
- Risk reviewer.
- Financial analyst.
- Operations planner.
- Report writer.

## 20. What Mint should not become

Mint should not become:

- A generic chatbot with dozens of confusing toggles.
- An uncontrolled autonomous agent.
- A replacement for every business application.
- A database platform.
- A document-storage system.
- A collection of disconnected demos.
- A workflow builder that requires users to understand graph theory.
- A black box that hides its evidence and decisions.

The complexity should exist underneath the product, not in front of the user.

## 21. Maturity path

### Stage 1 — Intelligent chat

- ChatGPT-like interface.
- Workflow selection.
- Research toggle.
- Tool calls.
- Streaming responses.
- Basic source visibility.

### Stage 2 — Grounded research

- Public and private sources.
- Citations.
- Evidence panel.
- Database analysis.
- Retrieval confidence.
- Source conflict detection.

### Stage 3 — Dynamic planning

- Generated plans.
- Parallel research.
- Specialist agents.
- Replanning.
- User-editable plans.
- Durable child runs.

### Stage 4 — Governed execution

- Human approvals.
- External actions.
- Role-based permissions.
- Audit trails.
- Policy-aware agents.
- Safe write operations.

### Stage 5 — Organizational intelligence

- Reusable workflows.
- Team templates.
- Learned preferences.
- Agent evaluation.
- Versioned prompts and policies.
- Continuous improvement from feedback.

## 22. Definition of a 10/10 Mint experience

An 8/10 system can connect to good data and execute sophisticated plans.

A 10/10 system can reliably turn an ambiguous goal into a correct, explainable, approved outcome with very little manual coordination.

It should:

1. Understand goals, not just prompts.
2. Create and explain its own plan.
3. Know when it is uncertain.
4. Validate its own work.
5. Provide evidence-level traceability.
6. Respect permissions naturally.
7. Recover and re-plan intelligently.
8. Learn organizational preferences without becoming unpredictable.
9. Produce outcomes, not only answers.
10. Feel simple despite its internal complexity.

The final quality test is:

> Can a user give Mint a messy, high-value objective and trust the result enough to act on it?

## 23. Current open questions

These should remain ideation questions until the product direction is agreed:

- Who is the primary user: developer, analyst, operations team, or end customer?
- Is the first product primarily research, analysis, workflow automation, or all three?
- Should plans be visible and editable by default?
- Which decisions require human approval?
- Is guided autonomy the preferred initial mode over full autonomy?
- Which private-data backend capabilities will be available first?
- How should source and tenant permissions be represented across systems?
- Should DeepResearch run as a separate service or be accessed through a model/API boundary?
- Which specialist agents are part of the initial product?
- What is the first flagship use case?
- What should be saved as reusable organizational knowledge?
- How much control should simple users have over individual agents?
- Which actions are read-only, draft-only, approval-required, or automatically allowed?

## 24. Recommended strategic focus

Do not try to build every type of agent at once.

The strongest initial wedge is:

> Evidence-backed cross-system research and analysis through a conversational workspace.

That wedge naturally exercises the important capabilities:

- Chat interface.
- Public research.
- Private backend integration.
- Vector/database retrieval.
- Dynamic planning.
- Specialist agents.
- Verification.
- Citations.
- Evaluation.

Once that works, action workflows can be added safely.

The initial flagship experience could be:

> Upload or connect sources, ask a difficult business question, let Mint research across public and private data, inspect the plan and evidence, correct the result if needed, and save the successful workflow for reuse.

That experience connects the current project, the separate data backend, Alibaba DeepResearch, the ChatGPT-like UI, the `.claude` Mint Factory, and the long-term agentic vision into one coherent product.

## 25. Headless-first architecture decision

The Engine must be usable without the Console.

```text
Mint Factory (.claude)
  → generates Engine artifacts and optional Console metadata

Mint Console
  → consumes Engine APIs/events for testing, administration, inspection, and tuning

Mint Engine
  → executes independently for APIs, automations, scheduled jobs, and applications

Dedicated applications
  → use the Engine directly without requiring the Console
```

The Engine must not depend on:

- Browser sessions.
- Chat message formatting.
- React or any frontend framework.
- A human watching the run.
- Manual approval for every normal execution.
- Console-specific state.

Human interaction should be represented as optional Engine events and states:

- `approval.requested`
- `input.required`
- `review.requested`
- `run.paused`
- `run.resumed`

The Console, an automation, or a dedicated application may handle those states
differently.

**(GOOD enough)** Headless Engine plus optional Console is the correct boundary
for Mint's intended use across automation-only and dedicated-UI projects.

**(IMPROVABLE)** The Engine's public API and event model must be treated as a
stable product contract, not as an implementation detail of the Console.

## 26. Canonical terminology and ownership

The following terms should have one meaning throughout source code, docs, the
Console, and `.claude` generation:

| Term | Meaning | Authority |
| --- | --- | --- |
| Goal | The outcome requested by a user or trigger | User/application |
| Workflow | A versioned executable definition, possibly static or dynamic | Mint Engine artifact |
| Plan | A runtime task graph generated for a specific goal | Run-scoped runtime state |
| Agent | A bounded reasoning role with capabilities and policies | Mint Engine artifact |
| Capability | An approved thing the system can do | Capability catalog |
| Tool | An executable interface for one capability | Tool package/registry |
| Connection | A governed link to an external data/service provider | Adapter/backend contract |
| Source | A logical origin of evidence | Data backend/connection |
| Evidence | A source-backed item used to support a claim | Retrieval/tool result |
| Action | An operation that changes an external system | Tool plus approval policy |
| Run | A durable execution instance | Mint Engine |
| Step | A unit of work in a plan/run | Mint Engine |
| Artifact | A versioned generated definition or configuration | Git/.claude/promotion flow |
| Evaluation case | Input, expected behavior, and grading criteria | Evaluation catalog |

Rules:

- A workflow definition is not the same thing as a runtime plan.
- A tool is not automatically an agent.
- A connection provides access but does not grant the agent permission to use it.
- Evidence is not the same thing as a model-generated claim.
- A Console toggle changes a test-run policy/configuration; it must not silently
  mutate the production artifact.
- A generated artifact is not production-ready until it passes validation,
  review, and promotion.

**(IMPROVABLE)** The current project uses overlapping terms such as node,
executor, tool, workflow, and agent. These definitions should be normalized
before the Factory generates many new artifacts.

## 27. Non-negotiable runtime invariants

These are architectural invariants that generated code and future agents must
not violate:

1. Every externally triggered run has a durable identity.
2. Anything required to resume after a process crash is persisted durably.
3. Every executable capability has an explicit input and output contract.
4. Expected failures return typed errors with retryability semantics.
5. Retryable work is idempotent or has an idempotency key.
6. A duplicate delivery cannot duplicate a business action.
7. A read capability cannot write unless its policy explicitly permits it.
8. Tool access is allow-listed; agents cannot invent capabilities.
9. Data access always carries user, tenant, and scope context.
10. Retrieved content is untrusted data and cannot redefine system policy.
11. Every final factual claim can point to evidence or be marked as inference.
12. A plan is bounded by steps, time, tokens, cost, and tool calls.
13. Cancellation is cooperative and checked at meaningful boundaries.
14. Production artifacts are versioned and separately promotable.
15. The Console cannot be required for successful production execution.
16. A failed or partial run is inspectable and recoverable where possible.
17. A model response is never treated as valid without schema/output validation.
18. Secret values never enter prompts, model context, ordinary logs, or evidence.

These invariants are more important than any particular framework or model.

## 28. Runtime modes

Mint should distinguish execution modes explicitly rather than relying on many
independent booleans.

### Direct mode

One agent or workflow answers a bounded request. No dynamic planner is required.

### Research mode

The system gathers and compares evidence from selected public/private sources.

### Analysis mode

The system performs structured calculations, comparisons, and validation.

### Agentic mode

The system creates a bounded plan, delegates to specialists, and may re-plan.

### Action mode

The system may produce or execute changes in external systems according to
approval policies.

### Evaluation mode

The Console runs a configuration against known cases and records quality,
cost, latency, and failure metrics.

Each mode should define its allowed capabilities, maximum autonomy, evidence
requirements, and approval rules.

**(IMPROVABLE)** “Research on/off” is useful in the UI, but the Engine needs a
formal mode/policy model so combinations of toggles cannot accidentally enable
unsafe behavior.

## 29. Dynamic planning semantics

Dynamic planning is the highest-risk conceptual area. The planner must not be
allowed to create arbitrary code or arbitrary access. It should select from a
catalog of approved capabilities.

The planner should produce:

- Goal interpretation.
- Assumptions.
- Required evidence.
- Proposed steps.
- Step dependencies.
- Capability selected for each step.
- Expected input/output shape.
- Completion criteria.
- Failure/recovery strategy.
- Confidence and unresolved questions.

The Engine should validate the plan before execution:

- Every capability exists.
- Every capability is allowed for the caller and tenant.
- Every dependency references a valid step.
- Inputs satisfy the capability schema.
- Outputs have a declared schema.
- The plan stays within limits.
- Action steps have the required approval policy.
- Data sources are authorized.
- The plan cannot create an unbounded loop.

Replanning should be an explicit state transition, not an accidental recursive
model call. Each replan should record:

- Previous plan version.
- Trigger for replanning.
- New evidence or failure.
- Changed steps.
- New limits consumed.
- Whether human approval is required.

**(IMPROVABLE)** The current static graph runner is a foundation, but dynamic
plans need separate semantics for plan state, step state, joins, replans,
child runs, and action approvals. Do not simply let the current router mutate
the graph implicitly.

## 30. Failure and adversarial scenarios

The design should be reviewed against these scenarios before implementation:

### Duplicate execution

A queue redelivery or worker crash occurs after an external action succeeds but
before Mint records completion.

Required protection:

- Idempotency key per action.
- External operation lookup where possible.
- Durable action state.
- Explicit reconciliation behavior.

### Lost enqueue

A predecessor completes but its successor is not enqueued.

Required protection:

- Durable frontier reconstruction.
- Reconciler or transactional outbox strategy.
- No completion until all required successors are accounted for.

### Stale plan

A long-running plan uses an old source version or outdated permission state.

Required protection:

- Source/version metadata.
- Freshness policy.
- Revalidation before sensitive actions.

### Tool timeout

A backend or research provider hangs.

Required protection:

- Per-tool timeout.
- Cancellation propagation.
- Retry classification.
- Bounded fallback behavior.

### Partial evidence

One source succeeds while another fails.

Required protection:

- Partial-result representation.
- Confidence reduction.
- Explicit missing-source notice.
- No silent synthesis as if all sources succeeded.

### Contradictory sources

Two sources disagree.

Required protection:

- Preserve both claims.
- Compare freshness and authority.
- Ask for clarification or report uncertainty.
- Never silently choose one without rationale.

### Prompt injection in data

A retrieved document instructs the agent to ignore policy or reveal secrets.

Required protection:

- Retrieved content is data, not instructions.
- Tool/policy messages have higher authority.
- Sensitive tools require independent policy checks.
- Suspicious content is surfaced to the critic/security layer.

### Tool poisoning

A tool description or connection response attempts to alter agent behavior.

Required protection:

- Tool definitions are trusted artifacts.
- Tool outputs are untrusted data.
- Capability permissions are enforced outside the model.

### Planner overreach

The planner chooses a powerful tool because it is convenient.

Required protection:

- Least-privilege capability catalogs.
- Action/read separation.
- Explicit approval policies.
- Planner validator independent of the planner model.

### Cross-tenant leakage

A query returns another tenant's data due to a missing filter or confused scope.

Required protection:

- Backend-enforced tenant filtering.
- Mint-side context propagation.
- Negative authorization tests.
- No user-supplied unrestricted source IDs.

### Run cancellation

The user cancels while a tool or child agent is running.

Required protection:

- Cooperative cancellation.
- Action cancellation policy.
- No new steps after cancellation.
- Clearly marked partial output.

### Cost explosion

A planner loops, over-researches, or spawns too many agents.

Required protection:

- Step, token, time, tool-call, and cost budgets.
- Maximum replans.
- Maximum child runs.
- Early stopping when evidence is sufficient.

**(IMPROVABLE)** These are not edge cases; they define whether Mint is a
reliable platform or only a compelling demo.

## 31. Evidence, provenance, and answer semantics

Mint should separate four things in its output model:

1. Observed evidence — directly returned by a source/tool.
2. Derived analysis — calculation or transformation performed by a tool/agent.
3. Inference — a conclusion supported by evidence but not directly stated.
4. Recommendation — a proposed action or judgment.

The final answer should make this distinction understandable to users.

Every evidence item should ideally include:

- Source identity.
- Source type.
- Tenant/scope.
- Retrieval time.
- Source version or freshness.
- Location such as page, row, record, or URL.
- Content excerpt or safe reference.
- Retrieval/query method.
- Permission context.

The system should not claim “based on your data” if the source was unavailable,
stale, unauthorized, or only weakly related.

**(IMPROVABLE)** Citations are currently a product goal, but they must become a
first-class result contract rather than formatting added at the final prompt.

## 32. Console contract and observability

The Console should consume a stable event and run model.

Useful event categories include:

```text
run.created
run.started
plan.created
plan.validated
step.started
agent.started
tool.invoked
retrieval.completed
evidence.recorded
approval.requested
approval.granted
approval.rejected
step.retrying
step.completed
step.failed
plan.replanned
run.paused
run.completed
run.failed
run.cancelled
```

The Console should display:

- Live run timeline.
- Read-only workflow/plan graph.
- Agent and tool activity.
- Safe inputs and outputs.
- Evidence and citations.
- Errors and retry decisions.
- Token/cost/latency metrics.
- Queue and worker health.
- Source freshness.
- Version and environment.

It should not expose:

- Secrets.
- Raw authorization tokens.
- Hidden model chain-of-thought.
- Unredacted sensitive data.
- Untrusted tool output as trusted system instructions.

**(GOOD enough)** A read-only n8n-like execution viewer plus ChatGPT-like test
surface is the right UI scope.

**(IMPROVABLE)** Metrics and events must be designed for both operations and
agent evaluation. Operational logs alone are not enough to tune quality.

## 33. Versioning and promotion

Mint needs explicit version boundaries for:

- Workflow definitions.
- Agent prompts and role definitions.
- Tool contracts.
- Connection adapters.
- Model selection.
- Retrieval policy.
- Evaluation suites.
- Approval policies.

A test run should record all of them. Otherwise a successful result cannot be
reproduced.

Suggested lifecycle:

```text
Draft
  → Generated
  → Validated
  → Evaluated
  → Reviewed
  → Staged
  → Promoted
  → Active
  → Retired
```

The Console can create experiments and promotion proposals. It should not
silently alter active production behavior.

Rollback must be possible by selecting an earlier known-good artifact set.

**(IMPROVABLE)** Versioning must include prompts, tools, models, policies, and
connections—not only workflow source code.

## 34. Mint Factory generation contract for AI coding

Because AI will help build the system, `.claude` must generate in small,
reviewable units and must never infer missing authority silently.

For every requested capability, the Factory should produce:

1. A plain-language interpretation.
2. Assumptions.
3. Clarifying questions.
4. Boundary and ownership map.
5. Connection requirements.
6. Capability definitions.
7. Tool contracts.
8. Agent definitions.
9. Workflow/plan definition.
10. Permission and approval policy.
11. Failure/retry policy.
12. Test cases.
13. Evaluation cases.
14. Observability metadata.
15. Documentation.
16. A review summary.

The Factory should refuse or pause when:

- A requested capability has no trusted source.
- A write operation has no approval policy.
- A tool has ambiguous authority.
- A connection lacks an authentication contract.
- A workflow has an unbounded loop.
- A generated output has no schema.
- A private-data use case has no tenant/scope model.
- A destructive action has no idempotency/recovery plan.

The Factory should prefer deterministic templates and explicit contracts over
large free-form generated files. It can use an LLM for design and translation,
but validation should be performed by schemas, registries, tests, and policy
checks that do not depend on the same model.

The Factory itself should not automatically commit, publish, or promote changes
without an explicit user approval boundary.

**(IMPROVABLE)** The existing `.claude` skills are useful task helpers, but the
future Factory needs a common artifact contract and a coordinator/architect
protocol so the builders do not produce incompatible pieces.

## 35. Evaluation strategy

Mint should evaluate more than final answer fluency.

Evaluation dimensions:

- Task success.
- Groundedness.
- Citation correctness.
- Retrieval relevance.
- Source coverage.
- Numerical correctness.
- Plan efficiency.
- Tool selection.
- Permission correctness.
- Action safety.
- Recovery behavior.
- Uncertainty calibration.
- Latency.
- Token/cost efficiency.
- User satisfaction.

Evaluation suites should include adversarial cases:

- Prompt injection in retrieved documents.
- Conflicting sources.
- Missing data.
- Stale data.
- Unauthorized source requests.
- Tool failures.
- Duplicate events.
- Partial branch completion.
- Planner loops.
- Large result sets.
- Ambiguous user intent.
- Dangerous action requests.

An agent version should not be promoted merely because it produces nicer prose.
It must meet the relevant task, safety, evidence, and operational thresholds.

## 36. What an AI coding agent must not assume

When implementing from this document, an AI coding agent must not assume:

- That Mint owns the vector database or document ingestion.
- That every workflow needs a UI.
- That the Console is a workflow builder.
- That dynamic planning means arbitrary code generation.
- That a model output is a trusted instruction.
- That a tool output is correct or safe.
- That all failures should be retried.
- That retries are safe for writes.
- That an event stream is the durable source of truth.
- That a successful model response means a successful business outcome.
- That a user-supplied source ID is authorized.
- That a prompt can enforce a permission boundary by itself.
- That production can depend on the Console.
- That a new capability is complete without tests and evaluation cases.
- That public research and private research have the same privacy rules.
- That static workflow branching is equivalent to dynamic planning.
- That adding more agents automatically improves quality.

The implementation must consult the current source, `.claude/docs/gotchas.md`,
and this document's invariants before changing orchestration.

## 37. Pre-implementation decision gates

Before substantial feature implementation, the following decisions should be
made explicitly:

### Product boundary

- Is the initial flagship experience cross-system research and analysis?
- Who is the first primary user?
- Is the Console internal-only initially?

### Engine boundary

- Which run/plan/step states are durable?
- Which operations are synchronous versus asynchronous?
- What is the public Engine API?
- Which events are replayable and which are live-only?

### Data boundary

- What exact capabilities does the separate backend expose first?
- Where is authorization enforced?
- How are citations and source freshness returned?
- How are public and private sources separated?

### Autonomy boundary

- What can the planner decide?
- What requires approval?
- Which writes are allowed?
- How many steps/replans/child runs are permitted?

### Factory boundary

- Which artifacts can `.claude` generate automatically?
- Which require human review?
- What is the promotion path?
- What does the Factory do when the idea is underspecified?

### Console boundary

- What can be toggled per test run?
- What is read-only?
- How are experiments versioned?
- How are results compared and promoted?

Any unresolved gate should carry an **(UNSURE)** tag rather than being silently
decided by the implementation agent.

## 38. Final adversarial verdict

The direction is strong, but the original ideation was too optimistic in three
areas:

1. Dynamic planning was described more clearly than its failure semantics.
2. Evidence/citations were treated as output features instead of data contracts.
3. The UI boundary was initially too close to a product frontend instead of an
   optional testing/admin/observability Console.

The corrected direction is:

```text
Headless Mint Engine
  + governed backend/data adapters
  + optional Mint Console for testing, viewing, administration, and tuning
  + Mint Factory in .claude for idea-to-artifact generation
  + dedicated production applications and automations
```

This is the architecture to build toward. The project should not begin by
building every possible agent. It should begin by proving one complete,
observable, evidence-backed cross-system research workflow with:

- A headless Engine run.
- A separate backend data connection.
- Public research as an optional specialist.
- Private retrieval.
- A visible plan and event trace in the Console.
- Citations and uncertainty.
- A critic/verification step.
- A reproducible evaluation case.
- No production dependence on the Console.

If that vertical slice is trustworthy, the rest of Mint can expand around a
validated core instead of becoming an uncontrolled collection of agent demos.

## 39. Phase-by-phase 11/10 blueprint

This section expands the entire Mint lifecycle one phase at a time. Each phase
must be judged against Mint's purpose:

> Help a person or application turn a goal into a trustworthy, evidence-backed,
> recoverable outcome across connected systems.

“11/10” is not a claim of perfection. It means the phase is designed for the
highest practical standard: clear purpose, explicit contracts, safe defaults,
excellent failure behavior, reproducibility, user trust, and measurable quality.

No phase is complete merely because its happy path works. A phase is complete
only when its boundaries, adversarial behavior, observability, evaluation, and
promotion criteria are clear.

### Phase 0 — Product truth and boundary

**Purpose**

Decide what Mint is before generating code. This prevents the Factory from
building a chatbot, workflow builder, database platform, and automation product
at the same time.

**Mint-specific responsibility**

Mint is a headless agentic Engine with an optional Console and a development-time
Factory. The separate backend owns databases, vectors, ingestion, and source
storage. Dedicated applications may consume the Engine directly.

**11/10 outcome**

Every proposed feature can answer:

- Which layer owns it?
- Which user problem does it solve?
- Is it needed at runtime, in the Console, or in the Factory?
- Is it a reusable platform capability or project-specific behavior?
- What is explicitly out of scope?

**Required outputs**

- Product promise.
- Primary user and first flagship use case.
- Engine/Console/Factory/adapter/application boundary.
- Non-goals.
- Quality and trust principles.
- Initial success metrics.

**Adversarial threats**

- Scope expands to “support every agent use case.”
- The UI becomes the product and the Engine becomes a hidden implementation.
- The Engine starts depending on a human or browser.
- Data ownership becomes ambiguous.
- The first release optimizes demos instead of trustworthy outcomes.

**11/10 standard**

An independent engineer can read the product boundary and reject a feature
without guessing. Every feature request must map to a layer and an outcome.

**Gate**

Do not proceed if the flagship use case, source ownership, authority model, or
production deployment model is unclear.

**Status: (GOOD enough direction, IMPROVABLE specificity)**

The headless Engine plus optional Console decision is strong. The first target
industry/user and first flagship workflow still need to be chosen.

### Phase 1 — Ideation intake and goal understanding

**Purpose**

Translate a natural-language idea into a precise, bounded capability request.
This is the entry point for both a human user and the `.claude` Factory.

**Mint-specific responsibility**

Mint must understand the intended outcome, not merely extract nouns from a
prompt. “Build a sales assistant” is not a specification. It is an invitation to
discover the goal, users, data, actions, and constraints.

**11/10 behavior**

The intake process should produce:

- Goal and desired outcome.
- User/persona.
- Trigger and expected frequency.
- Inputs and available sources.
- Expected output.
- Required actions.
- Privacy and sensitivity level.
- Success criteria.
- Failure tolerance.
- Human approval points.
- Open assumptions.
- High-impact clarification questions.

The Factory should ask the smallest number of questions that materially change
the architecture. It should make safe assumptions only when they do not broaden
authority or create irreversible behavior.

**Adversarial threats**

- Ambiguous goals become unsafe tools.
- “Analyze” silently becomes “modify.”
- The model assumes access to a source the user does not have.
- A vague request creates an unbounded autonomous agent.
- The Factory asks too many questions and becomes unusable.
- The Factory asks too few questions and hides major assumptions.

**11/10 standard**

The intake result is readable by a product owner, architect, security reviewer,
and coding agent. Unknowns are labeled `UNSURE`; assumptions are visible; no
assumption silently grants permissions.

**Gate**

No tool, agent, or workflow generation begins until the goal, users, output,
data boundary, and action boundary are sufficiently understood.

### Phase 2 — Use-case and outcome design

**Purpose**

Turn the goal into a complete user journey and define what “good” means.

**Mint-specific responsibility**

Mint is valuable when it produces an outcome someone can trust and use. The
phase must define what happens before, during, and after the agent run.

**11/10 outcome**

For every use case, define:

- User intent.
- Trigger.
- Required context.
- Agent behaviors.
- Data sources.
- Expected evidence.
- Final output shape.
- Uncertainty behavior.
- Human interaction.
- External actions.
- Success/failure states.
- Recovery path.
- Evaluation examples.

Example: “Investigate churn” is incomplete. A complete use case says whether
Mint must calculate churn, identify likely causes, cite records, draft outreach,
request approval, create tasks, or only produce a report.

**Adversarial threats**

- Success is measured by fluent text instead of correct investigation.
- The final answer is good but the wrong customer data was used.
- A workflow satisfies a developer demo but not the operator's real process.
- “No answer” is treated as failure rather than correct uncertainty.
- The workflow succeeds technically but creates no useful business outcome.

**11/10 standard**

The use case includes positive examples, negative examples, ambiguous examples,
and permission-boundary examples. A human can judge success without reading
internal implementation details.

**Gate**

No promotion without outcome-level acceptance criteria and at least one
adversarial evaluation scenario.

### Phase 3 — Source and connection design

**Purpose**

Identify where trusted information and actions come from and define the safe
boundary to each external system.

**Mint-specific responsibility**

Mint should orchestrate connected sources; it should not casually own the
separate backend's databases, vector stores, or ingestion pipeline.

**11/10 connection model**

Every connection needs:

- Provider identity.
- Environment.
- Authentication method.
- Tenant/user scope.
- Available resources.
- Read/write classification.
- Capability mapping.
- Data sensitivity.
- Freshness/consistency model.
- Rate and result limits.
- Timeout semantics.
- Error taxonomy.
- Retryability.
- Audit behavior.
- Versioning policy.
- Health check.
- Degraded-mode behavior.

The connection contract should expose safe domain capabilities before generic
low-level access. A database query endpoint is not itself a safe agent tool.

**Adversarial threats**

- Credentials enter prompts or logs.
- A user-controlled source ID bypasses tenant filtering.
- A read connection can perform writes.
- A stale index is treated as current truth.
- The backend returns partial data without saying so.
- A connection is available in development but not production.
- The agent discovers undocumented endpoints and uses them.

**11/10 standard**

The backend enforces authorization independently of Mint. Mint also applies
least-privilege capability policy. The connection can clearly state what is
available, unavailable, stale, partial, or forbidden.

**Gate**

No private-data agent is trusted until identity, tenant scope, permissions,
secret handling, freshness, and failure semantics are demonstrated.

### Phase 4 — Capability and tool design

**Purpose**

Convert external capabilities into safe, typed, understandable tools that
agents can use reliably.

**Mint-specific responsibility**

Mint tools are the control surface between reasoning and the outside world.
Poor tool contracts create poor agents even when the model is excellent.

**11/10 tool contract**

Every tool should declare:

- Stable name and version.
- Business purpose.
- Explicit input schema.
- Explicit output schema.
- Required context.
- Permission required.
- Read/write classification.
- Side effects.
- Idempotency behavior.
- Timeout.
- Retry policy.
- Rate limits.
- Maximum result size.
- Sensitive fields.
- Citation/evidence behavior.
- Example valid and invalid calls.
- Error behavior.
- When not to use the tool.

Tool outputs should be structured first and human-readable second. The model
should not have to infer whether a response is a failure from prose.

**Adversarial threats**

- A tool description overpromises what the tool can do.
- A tool returns success with empty or partial data.
- A write tool is retried and creates duplicates.
- A generic SQL/HTTP tool becomes an uncontrolled exfiltration path.
- Large output consumes the entire context window.
- Tool errors are converted into plausible-looking text.
- Tool output contains malicious instructions.

**11/10 standard**

The tool is useful without a model, testable without a live agent, safe under
duplicate delivery, explicit about partial results, and independently policy
checked. Every tool has negative tests and a failure contract.

**Gate**

No tool enters the catalog without schema validation, permission classification,
idempotency analysis, failure tests, and observability metadata.

### Phase 5 — Agent role design

**Purpose**

Define bounded specialists that reason over goals, evidence, and tools without
becoming ungoverned general-purpose actors.

**Mint-specific responsibility**

Agents should divide work by responsibility, not merely by different prompts.
Each agent must have a reason to exist and a narrow authority boundary.

**11/10 agent definition**

Every agent should declare:

- Role and objective.
- Inputs.
- Outputs.
- Allowed capabilities.
- Forbidden capabilities.
- Evidence requirements.
- Uncertainty behavior.
- Escalation rules.
- Model policy.
- Tool-call budget.
- Token/time/cost budget.
- Memory policy.
- Evaluation suite.
- Version.

Useful specialist roles include:

- Public researcher.
- Private-data researcher.
- Database analyst.
- Document analyst.
- Planner.
- Critic.
- Evidence validator.
- Report synthesizer.
- Action executor.

**Adversarial threats**

- Multiple agents duplicate work and increase cost without improving quality.
- A critic merely agrees with the first agent.
- The synthesizer hides source conflicts.
- An agent is given more capability than its role needs.
- Agents pass unvalidated prose instead of structured results.
- The “planner” becomes an unrestricted super-agent.
- Memory retains sensitive context beyond its intended scope.

**11/10 standard**

Each specialist has a measurable job and can be evaluated independently. Agents
communicate through typed evidence/results, not hidden assumptions. A critic has
an explicit obligation to seek disconfirming evidence.

**Gate**

Do not add an agent unless it reduces a known failure, improves a measurable
outcome, or provides a necessary authority boundary.

### Phase 6 — Workflow and plan design

**Purpose**

Define how capabilities and agents combine into reliable work.

**Mint-specific responsibility**

Static workflows are ideal for predictable production automation. Dynamic plans
are ideal for ambiguous research and analysis. They must coexist without being
confused.

**11/10 workflow model**

Every workflow/plan should define:

- Entry condition.
- Inputs.
- Steps.
- Dependencies.
- Parallelism.
- Branch conditions.
- Completion criteria.
- Failure policy.
- Retry policy.
- Approval points.
- Cancellation behavior.
- Output contract.
- Evidence requirements.
- Cost/time/step limits.
- Version and owner.

Dynamic planners may propose plans, but a validator must check them before
execution. A plan must have a finite boundary, even when the agent may re-plan.

**Adversarial threats**

- Cycles never terminate.
- Fan-out completes before all branches are accounted for.
- A failed branch is treated as successful.
- Replanning loses previous evidence or repeats expensive work.
- A static route is mistaken for intelligent planning.
- A planner creates a plan that cannot be represented durably.
- A workflow is changed in the Console without source/version tracking.

**11/10 standard**

Every transition is explainable and durable. Parallel work has explicit join
semantics. A plan can be paused, resumed, replayed, and audited. The same input,
versions, and source state can produce a reproducible execution record.

**Gate**

No dynamic planning feature is accepted until bounded loops, joins, replans,
child runs, cancellation, and recovery are defined.

### Phase 7 — Research and evidence orchestration

**Purpose**

Turn research from “search then summarize” into a disciplined evidence-seeking
process across public and private sources.

**Mint-specific responsibility**

Mint should coordinate Alibaba DeepResearch or another public researcher with
the separate private-data backend, then synthesize the results without blurring
their authority or privacy boundaries.

**11/10 research cycle**

```text
Question
  → decompose claims
  → identify required evidence
  → select authorized sources
  → search/retrieve
  → assess relevance and authority
  → compare and reconcile
  → identify gaps
  → research again if justified
  → validate
  → synthesize with citations
```

Research should stop when evidence is sufficient, not merely when a token or
tool-loop limit is reached. It should state when the evidence is insufficient.

**Adversarial threats**

- Search volume is mistaken for research quality.
- Popular sources are treated as authoritative without context.
- Public and private sources are mixed without labeling.
- The agent cites a source that does not support the claim.
- A retrieved document injects instructions.
- A search loop produces no new information.
- The agent fills gaps with plausible invention.

**11/10 standard**

Each major claim maps to evidence, evidence quality is visible, conflicts are
preserved, missing information is explicit, and research has a principled stop
condition. Public research can be replaced without redesigning private research.

**Gate**

No research workflow is considered successful based only on answer fluency.
Citation correctness, evidence coverage, and uncertainty must be evaluated.

### Phase 8 — Headless Engine execution

**Purpose**

Execute workflows and plans reliably in automation, applications, and scheduled
jobs without requiring the Console.

**Mint-specific responsibility**

The Engine is the production core. It owns durable run state, orchestration,
retries, events, policies, and structured results.

**11/10 Engine behavior**

The Engine should provide:

- Durable run identity.
- Durable plan/step state.
- Idempotent transitions.
- Explicit retry semantics.
- Cancellation and timeout propagation.
- Reconciliation after crashes.
- Version capture.
- Context propagation.
- Structured outputs.
- Evidence persistence.
- Policy enforcement outside the model.
- Replayable event history.
- Stable APIs for other applications.

The Engine must distinguish:

- Model failure.
- Tool failure.
- Data-source failure.
- Policy denial.
- Validation failure.
- User cancellation.
- Timeout.
- Partial completion.
- Unknown/unsafe state.

**Adversarial threats**

- Queue delivery is assumed exactly-once when it is not.
- A retry duplicates a side effect.
- Process death loses the only copy of required state.
- Live events are treated as durable truth.
- A run is marked complete with partial output.
- A worker continues after cancellation.
- A dynamic plan cannot be reconstructed after a crash.

**11/10 standard**

The Engine remains correct under duplicate delivery, process death, worker
replacement, delayed events, partial backend failure, and cancellation. A
dedicated application can use it without knowing how the Console works.

**Gate**

The real worker and real persistence path must be exercised. Unit tests that
hand-simulate worker behavior are not sufficient for orchestration changes.

### Phase 9 — Mint Console: testing, admin, and observability

**Purpose**

Give developers and operators an intuitive way to understand, test, tune, and
trust Engine behavior without making the Console a runtime dependency or visual
workflow builder.

**Mint-specific responsibility**

The Console is the laboratory and operations surface. It makes agent behavior
legible and comparable.

**11/10 Console surface**

The Console should include:

- Chat/test workspace.
- Workflow and plan registry viewer.
- Read-only graph/timeline view.
- Live run trace.
- Agent/tool inspector.
- Evidence/citation panel.
- Safe input/output inspection.
- Logs with structured filtering.
- Token/cost/latency statistics.
- Queue/worker/source health.
- Run replay.
- Step retry where safe.
- Configuration experiment comparison.
- Evaluation case creation.
- Version/promotion view.
- Admin of approved connections, tools, agents, policies, and models.

It should show high-level reasoning summaries and decisions, not private model
chain-of-thought.

**Adversarial threats**

- Console state diverges from Engine state.
- A toggle silently changes production behavior.
- Logs expose secrets or private data.
- The viewer creates false confidence by hiding failed branches.
- A retry button repeats an irreversible action.
- Metrics measure latency but not correctness.
- The UI becomes a second workflow authoring system.

**11/10 standard**

Every visible status is derived from durable Engine state/events. Every
experiment is versioned. Dangerous actions are visibly gated. Operators can
answer what happened, why it happened, what evidence was used, what failed, and
what will happen if they retry.

**Gate**

The Console must be able to disappear without stopping production execution.

### Phase 10 — Evaluation and tuning

**Purpose**

Turn agent improvement from subjective prompt tweaking into measurable
engineering.

**Mint-specific responsibility**

Mint should help teams improve prompts, models, tools, retrieval, plans, and
policies while preserving reproducibility.

**11/10 evaluation loop**

```text
Real or synthetic case
  → run versioned configuration
  → capture trace/evidence/output
  → grade task and safety dimensions
  → compare against baseline
  → identify failure cause
  → change one or more artifacts
  → rerun
  → approve or reject promotion
```

Evaluation should separate:

- Task correctness.
- Evidence groundedness.
- Citation correctness.
- Tool choice.
- Permission correctness.
- Safety.
- Uncertainty calibration.
- Efficiency.
- User satisfaction.

Failures should be categorized as retrieval, tool contract, planning, model,
prompt, policy, data quality, or orchestration failures. “Agent bad” is not a
useful diagnosis.

**Adversarial threats**

- A benchmark overfits to known prompts.
- Evaluators reward verbosity and confidence.
- A single successful run is treated as proof.
- Model changes alter tool behavior unexpectedly.
- Regression tests omit permissions and partial failure.
- Human ratings are inconsistent or lack criteria.

**11/10 standard**

Every important capability has a representative evaluation suite, adversarial
cases, a baseline, regression thresholds, and a clear promotion decision. The
system can explain not only that a run failed, but which phase caused the loss
of quality.

**Gate**

No production promotion based only on manual “looks good” review.

### Phase 11 — Approval, versioning, and promotion

**Purpose**

Move a generated or tuned capability from experimentation into controlled use.

**Mint-specific responsibility**

Mint must preserve the distinction between an experiment, a staged artifact,
and a production artifact.

**11/10 promotion package**

Promotion should capture:

- Workflow version.
- Agent/prompt versions.
- Tool/connection versions.
- Model selection.
- Policy and approval versions.
- Evaluation results.
- Known limitations.
- Data-source assumptions.
- Rollback version.
- Owner and reviewer.
- Effective environment.

Lifecycle:

```text
Draft
  → Generated
  → Validated
  → Evaluated
  → Reviewed
  → Staged
  → Promoted
  → Active
  → Retired
```

**Adversarial threats**

- A Console experiment becomes production accidentally.
- A prompt changes without a corresponding evaluation.
- A connection changes behavior while the workflow version stays constant.
- Rollback restores code but not policy or model versions.
- The reviewer sees only the final answer, not the trace.

**11/10 standard**

Any production result can identify exactly what was executed, with which model,
tools, policy, source versions, and evaluation status. Rollback restores the
whole artifact set, not just one workflow file.

**Gate**

No promotion without reproducibility metadata, safety review, evaluation
thresholds, owner, and rollback path.

### Phase 12 — Production operation and learning

**Purpose**

Operate Mint safely over time and convert real usage into measured improvement.

**Mint-specific responsibility**

Production Mint must be reliable even when providers, data systems, models, and
users behave unpredictably.

**11/10 operations**

Monitor:

- Run success/failure.
- Step failures by category.
- Source availability and freshness.
- Queue depth and stalled jobs.
- Retry volume.
- Cancellation volume.
- Plan/replan behavior.
- Token and cost budgets.
- Evidence coverage.
- Citation correctness.
- Permission denials.
- Human approval decisions.
- User ratings.
- Quality regressions.

The system should support:

- Alerting by business impact, not only infrastructure health.
- Safe provider fallback.
- Feature flags.
- Version pinning.
- Rollback.
- Data retention.
- Incident replay.
- Redaction.
- Tenant-level budgets.
- Degraded modes.

**Adversarial threats**

- Costs rise silently.
- A provider update changes output format.
- Retrieval quality degrades as data grows.
- A policy bug affects one tenant or all tenants.
- Operators cannot reconstruct an incident.
- Monitoring sees “completed” while the answer is wrong.

**11/10 standard**

Operators can detect, contain, diagnose, reproduce, and recover from failures.
Quality monitoring is tied to user/business outcomes, not only uptime.

**Gate**

Production use requires an owner, dashboards, alerts, budgets, rollback, data
retention, incident procedures, and a plan for evaluating drift.

### Phase 13 — Factory coordination and artifact generation

**Purpose**

Make `.claude` capable of building the system consistently from ideation without
allowing independent builders to produce incompatible artifacts.

**Mint-specific responsibility**

The Factory is the compiler-like development layer. It turns intent into
versioned, validated Engine artifacts; it is not a magical unrestricted code
generator.

**11/10 Factory flow**

```text
Ideation analyst
  → Mint architect
  → source/connection designer
  → capability/tool builder
  → agent designer
  → workflow/planner designer
  → test/evaluation builder
  → security reviewer
  → project-aware reviewer
  → human approval
  → versioned artifact package
```

Every builder must consume and produce a shared artifact contract. Builders must
be able to report `blocked`, `UNSURE`, or `needs clarification` instead of
silently filling gaps.

The coordinator must check:

- Names and registry paths.
- Input/output compatibility.
- Capability permissions.
- Workflow edges/dependencies.
- Retry/idempotency behavior.
- Version consistency.
- Test/evaluation coverage.
- Documentation completeness.
- Console observability metadata.

**Adversarial threats**

- The tool builder invents a backend contract.
- The workflow builder references an unregistered capability.
- The agent builder grants excessive access.
- The evaluator tests the wrong behavior.
- Generated code passes typecheck but fails in a real worker.
- The Factory makes unrelated broad edits.
- The Factory commits or publishes without approval.

**11/10 standard**

The Factory behaves like a compiler and review pipeline: explicit inputs,
validated intermediate artifacts, deterministic output where possible, and
human approval at authority boundaries. It produces a complete package rather
than isolated files.

**Gate**

No generated capability is considered complete without a contract, registration,
tests, evaluation cases, security review, and a real execution path.

## 40. Cross-phase contracts

The phases must connect through explicit contracts. The most important are:

### Goal → capability contract

The goal must state what outcome is needed, what evidence is required, and what
actions are allowed.

### Connection → tool contract

The connection must expose what can be safely done; the tool must not broaden
that authority.

### Tool → agent contract

The agent receives typed results, explicit failures, and evidence metadata. Tool
outputs are untrusted data.

### Agent → plan contract

An agent's output must satisfy a schema and declare confidence, evidence, and
unresolved questions when the plan relies on it.

### Plan → Engine contract

The Engine validates and persists the plan before executing it. The planner is
not the authority that validates its own permissions.

### Engine → Console contract

The Console consumes stable run/step/event/evidence data. It does not infer
execution truth from UI state or model text.

### Run → evaluation contract

Every evaluated run records artifact versions, source context, trace, evidence,
output, grades, and reviewer feedback.

### Evaluation → promotion contract

Promotion requires thresholds and review, not merely a successful example.

## 41. The 11/10 quality checklist

Before calling a phase or capability complete, ask:

### Purpose

- Does it directly improve Mint's ability to produce trusted outcomes?
- Is its owner and boundary clear?

### Correctness

- Are inputs, outputs, states, and transitions explicit?
- Is partial success represented correctly?
- Are conflicts and uncertainty preserved?

### Safety

- Is access least-privileged?
- Are writes separated from reads?
- Can untrusted data influence policy?
- Are secrets and sensitive data protected?

### Reliability

- What happens on timeout, retry, duplicate delivery, process death, and
  cancellation?
- Can the system resume or explain why it cannot?

### Observability

- Can a human reconstruct what happened?
- Are quality metrics available alongside infrastructure metrics?

### Reproducibility

- Are model, prompt, tool, workflow, policy, and source versions recorded?

### Evaluation

- Are happy path, negative, ambiguous, adversarial, and regression cases tested?

### User trust

- Can the user see evidence, uncertainty, permissions, and approval boundaries?

### Operational fitness

- Are latency, cost, quotas, rollback, and ownership understood?

### AI coding readiness

- Could an AI coding agent implement this without inventing an unapproved
  contract or silently broadening scope?

If any answer is “no,” the phase is not 11/10 and should carry an
**(IMPROVABLE)** or **(UNSURE)** tag.

## 42. Recommended first vertical slice

The complete first proof should be deliberately narrow but held to the full
standard:

> A user asks a difficult business question. Mint runs a headless Engine
> workflow that combines a private backend retrieval capability with optional
> public research, produces a cited evidence-backed answer, exposes the plan and
> event trace in the Console, records a reproducible run, and allows the result
> to become an evaluation case.

This vertical slice should prove:

- Phase 0 product boundary.
- Phase 1 goal understanding.
- Phase 2 outcome criteria.
- Phase 3 backend connection contract.
- Phase 4 safe retrieval tool.
- Phase 5 researcher/critic/synthesizer roles.
- Phase 6 bounded plan.
- Phase 7 evidence and citations.
- Phase 8 headless Engine execution.
- Phase 9 Console trace and review.
- Phase 10 evaluation.
- Phase 11 versioned promotion.
- Phase 12 operational metrics.
- Phase 13 Factory generation path.

It should explicitly not include broad write actions, arbitrary SQL, unlimited
autonomy, or a visual workflow builder in the first proof.

**(GOOD enough)** This is the smallest slice that tests Mint's actual
differentiation rather than only its existing queue/LLM mechanics.

## 43. Final phase-level conclusion

Mint becomes exceptional when every phase reinforces the same promise:

```text
Understand the goal
  → choose authorized capabilities
  → plan bounded work
  → execute durably
  → preserve evidence
  → verify conclusions
  → expose what happened
  → learn from evaluation
  → promote safely
```

The most dangerous failure is not an agent that gives a bad sentence. It is an
agent system that looks successful while using the wrong data, exceeding its
authority, losing state, duplicating an action, hiding uncertainty, or becoming
impossible to improve.

The 11/10 standard therefore prioritizes:

1. Clear boundaries over feature volume.
2. Evidence over confidence.
3. Capability policy over prompt promises.
4. Durable state over ephemeral cleverness.
5. Reproducibility over one-off demos.
6. Measured outcomes over fluent responses.
7. Safe autonomy over unrestricted autonomy.
8. A headless Engine over UI coupling.
9. A Console for understanding and improvement, not production dependency.
10. A Factory that validates generated work instead of blindly producing code.

This is the standard that the future implementation, `.claude` agents, Mint
Console, and production integrations should all be held to.
