# Stacked pull request handling

Apply these rules in [pr-loop](../SKILL.md) when working on a dependent pull request stack:

- **Bottom-up order.** Work one layer at a time from the lowest unmerged layer upward, applying the step 4 cycle limits to each layer independently.
- **Lower-layer root causes.** When an upper-layer finding has its root cause in a lower stack layer, switch to that lower layer, fix it via [`implement`](../../implement/SKILL.md) against its parent branch, stopping the loop without pushing if `implement` halts, cascade-rebase upstack layers, and resume the loop from that lower layer upward.
- **Advancing upstack.** Once a lower layer turns green, advance to the next upstack layer. Cascade-rebase and push the upstack layer via [`push`](../../push/SKILL.md) only when the lower layer received new commits or the upstack layer drifted from its parent; otherwise proceed directly to step 2.
- **Rebase conflicts.** Keep the coordinator thin during rebases: delegate straightforward mechanical conflict resolution and post-rebase verification against the parent branch to an implementation worker, or read and run [`decide`](../../decide/SKILL.md) on ambiguous conflicts before delegating resolution.
