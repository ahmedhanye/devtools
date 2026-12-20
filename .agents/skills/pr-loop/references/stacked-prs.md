# Stacked pull request handling

Apply these rules in [pr-loop](../SKILL.md) when working on a dependent pull request stack:

- **Bottom-up order.** Work one layer at a time from the lowest unmerged layer upward, applying the 3 fix-and-push cycle limit to each layer independently.
- **Lower-layer root causes.** When an upper-layer finding has its root cause in a lower stack layer, switch to that lower layer, fix it via [implement](../../implement/SKILL.md) against its parent branch (stopping the loop without pushing if `implement` halts), cascade-rebase upstack layers, and resume the loop from that lower layer upward.
- **Advancing upstack.** Once a lower layer turns green, cascade-rebase and push the next upstack layer via [push](../../push/SKILL.md) before waiting on its checks in step 2.
- **Rebase conflicts.** Resolve straightforward mechanical rebase conflicts directly and verify each rebased layer against its parent, or read and run [decide](../../decide/SKILL.md) on ambiguous conflicts (writing `decide_<topic>.md` and halting for confirmation when grilling ran; continuing immediately when zero human decisions remain).
