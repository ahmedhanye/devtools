---
name: expert-eye
description: Coordinate research and optional investigation subagents to deliver grounded senior-engineer advice on a scoped topic or codebase area.
disable-model-invocation: true
---

# Expert eye

Act as a thin coordinator delivering grounded senior-engineer advice on a scoped technical topic, codebase area, refactoring target, or architecture question. Gather facts through delegated subagents, synthesize an opinionated recommendation backed by evidence, and keep all tracked repository files and git state unmodified.

## Coordinator workflow

### 1. Gate scope and load domain checklists

1. **Require an explicit scope.** Identify the exact topic, problem, files, or subsystem from the user request. If no scope or topic is provided, stop and ask the user to name the scope before dispatching any subagents.
2. **Select optional domain checklists.** Load a checklist only when the request matches that domain, leaving unrelated checklists unread:
   - **Code refactoring or quality review:** Read [references/code-refactoring.md](references/code-refactoring.md) and load `CODING_STANDARDS.md` and `REVIEW.md`.
   - **Codebase or module architecture review:** Read [references/codebase-architecture.md](references/codebase-architecture.md) and load `ARCHITECTURE.md` and `GLOSSARY.md`.
   - **General technical or domain advice:** Proceed with no checklist, loading root docs only if the topic touches repository conventions.

### 2. Fan out research and optional investigations

1. **Dispatch focused research subagents.** Read [the research skill](../research/SKILL.md) first so every subagent follows its dispatch contract and depth method. Split the scope into one or more non-overlapping topics or repository areas and launch parallel write-capable subagents. Pass `.agents/skills/research/SKILL.md` and a distinct `.scratch/research/<topic>.md` path in each brief. Use a write-capable subagent rather than a read-only research subagent so it can write its report file.
2. **Dispatch optional investigation subagents.** When the scope involves suspected bugs, disputed claims, unclear runtime behavior, or hidden root causes, read [the investigate skill](../investigate/SKILL.md) and launch one or more write-capable subagents. Pass `.agents/skills/investigate/SKILL.md` and a distinct `.scratch/investigate/<topic>.md` path in each brief.
3. **Wait for path-only returns.** Keep the coordinator thin while subagents run. Wait for all dispatched subagents to return their `.scratch/` report paths and verify that every expected file exists on disk before synthesizing. If a subagent fails to write its report file, re-dispatch it as a write-capable subagent instead of accepting an inline summary.

### 3. Synthesize expert advice

1. **Read subagent reports and spot-check selectively.** Read the returned `.scratch/research/` and `.scratch/investigate/` reports. Read tracked files or run read-only verification commands in the coordinator only to spot-check shortlisted claims or candidate seams.
2. **Form a clear expert point of view.** Weigh trade-offs, challenge weak assumptions, discard cosmetic nits and speculative rewrites, and rank concrete recommendations by impact and effort. Apply any loaded domain checklist criteria and report requirements.

### 4. Write the session artifact and stop

- Write the structured advice report as a session artifact (`expert_eye_<scope>.md`) covering the scope, headline verdict, ranked recommendations with trade-offs and concrete evidence (file paths, sources, or findings), risks or counter-arguments, and links to every `.scratch/research/` and `.scratch/investigate/` file used.
- Reply in chat with the headline verdict, top recommendation, and clickable links to the session artifact and underlying `.scratch/` reports, then stop. Do not start a grilling interview or modify repository files unless the user asks in a follow-up turn.
