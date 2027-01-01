# Stacked pull request handling

Apply these rules in [pr-loop](../SKILL.md) when working on a dependent pull request stack:

- **Repository guide.** Read [stacked-prs.md](../../pull-request/references/stacked-prs.md) before rebasing, syncing, or pushing stack layers.
- **Bottom-up order.** Work one layer at a time from the lowest unmerged layer upward.
- **Lower-layer root causes.** When an upper-layer finding has its root cause in a lower stack layer, switch to that lower layer, apply the fix through step 3 verified against its parent branch, and resume the loop from that lower layer upward.
- **Advancing upstack.** Once a layer turns green, switch to the next upstack layer. Rebase and push it only when the lower layer received new commits or it drifted from its parent; otherwise start at step 2.
- **Rebase conflicts.** Delegate mechanical conflict resolution, rebase continuation, and parent-base verification to a worker; run [`decide`](../../decide/SKILL.md) first when a conflict is ambiguous.
