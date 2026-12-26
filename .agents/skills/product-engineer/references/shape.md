# Shape

Turn a product goal, refactor, or drifting Spec into a bounded outcome and independently verifiable vertical slices.

- **Frame the outcome.** Define the user or system problem, target audience, core workflows, observable outcomes, hard external contracts (public CLI flags, API routes, schemas, UI behaviors, and compatibility), and explicit non-goals.
- **Re-scope in-flight Specs.** When revisiting an existing Spec, inspect the parent Spec, child Tickets, and recently merged pull requests first. Prune completed or obsolete scope, merge or split remaining slices, and adjust boundaries to match shipped behavior.
- **Check domain language and UI flows.** When new or conflicting domain terms or hard-to-reverse architectural choices appear, read and run [domain-modeling](../../domain-modeling/SKILL.md) in read-only planning mode and list deferred `GLOSSARY.md` or ADR updates under `Domain doc follow-ups`. When visual layouts or interactive states are unsettled, route those choices through `prototype` instead of settling them purely in text.
- **Slice vertically.** Follow [issues](../../issues/SKILL.md) to split multi-part Specs into small, independently verifiable vertical Tickets with explicit `blocked_by` edges. Pair feature slices with targeted reliability, migration, or ergonomics slices when needed, and leave internal file paths and implementation recipes out of issue bodies.
