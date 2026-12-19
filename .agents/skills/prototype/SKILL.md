---
name: prototype
description: Build throwaway HTML prototypes in .scratch/prototypes/ paired with grilling rounds to settle UI layouts or state models. Use when exploring visual variants, layout trade-offs, or interactive state flows before editing application code.
---

## Workflow

1. **Build the round prototype and run `decide`.** Save all self-contained HTML options for the round in `.scratch/prototypes/<topic>/round-<N>.html`, then read and run [decide](../decide/SKILL.md) to verify any codebase or UI unknowns as needed and present the round's questions and options with each option linked directly to its local preview URL (`http://localhost:4173/<topic>/round-<N>.html#q<Q>-<opt>`).
2. **Iterate until settled.** Update `.scratch/prototypes/<topic>/round-<N>.html` across rounds as decisions evolve, then fold the winning design into the real codebase once approved.

## Notes

- Keep tracked application and source files unmodified until the winning design is approved.
- On Round 1, include the preview server command (`python3 -m http.server 4173 --bind 127.0.0.1 --directory .scratch/prototypes`) in the Round 1 grilling artifact context without starting a background server.
- **"What should this look like?":** [`references/ui.md`](references/ui.md)
- **"Does this logic or state model feel right?":** [`references/logic.md`](references/logic.md)
