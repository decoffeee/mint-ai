# Mint AI — Product Ideation and Future Direction

> Status: Ideation only. This document describes the product direction, mental model, future use cases, architectural intent, and open questions. It is not an implementation specification.

## 1. Executive vision

Mint should evolve from a graph-based LLM workflow runner into an interactive, explainable agentic work platform.

> Mint turns an ambiguous human goal into a transparent, evidence-backed, multi-step workflow across connected data sources, specialist agents, and approved actions.

The user should be able to describe an idea or business goal in natural language. Mint should then help design, build, run, inspect, improve, and reuse the resulting agent system.

Mint has two complementary products:

```text
Mint Factory (.claude)
  Turns an idea into connections, tools, agents, workflows, tests, and documentation.

Mint Runtime
  Executes those connections, tools, agents, workflows, plans, approvals, and actions.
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

## 5. Mint as an interactive ChatGPT-like workspace

Mint should have a simple conversational UI over the orchestration system.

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

### Simple mode

For normal users:

- Chat input.
- Research on/off.
- Internal knowledge on/off.
- Analysis mode.
- Verification mode.
- Action approval.
- Evidence panel.
- Progress trace.

### Builder/lab mode

For advanced users and developers:

- View generated plan.
- Inspect agents and tools.
- Edit plan steps.
- Change data sources.
- Disable or enable specialist agents.
- Compare model/prompt/tool configurations.
- Replay failed steps.
- Save successful workflows.
- Rate outputs.
- Build evaluation cases.
- Promote a run into a reusable workflow.

The user should not need to understand graph theory in simple mode. Complexity should remain available but not mandatory.

**(GOOD enough)** A ChatGPT-like interface is a strong product surface because it makes the orchestration system easy to use.

**(IMPROVABLE)** The controls should represent meaningful capabilities and modes, not expose dozens of low-level internal switches.

**(UNSURE)** The exact balance between automatic planning and user-authored workflow design needs product testing.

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
Install into Mint Runtime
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
