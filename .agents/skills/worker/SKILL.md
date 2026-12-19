---
name: worker
description: Enforce portable coordinator rules for delegating work to subagents and collecting path-only returns.
disable-model-invocation: true
---

- Exit read-only planning mode upfront with a delegation-only plan before dispatching work.
- Launch one fresh, built-in write-capable subagent directly with a descriptive role label instead of defining custom one-off types.
- Pass subagent playbooks and context files by path without reading them in the coordinator; read them only during inline fallback.
- Require workers to return only the exact written file path(s) with status recorded in the file header. Re-dispatch rather than accepting an inline dump if a write fails, and read the expected `.scratch/` path directly if a worker goes idle after a message delivery error.
- Fall back to inline execution only when subagent delegation is unavailable on the active platform.
