---
name: worker
description: Enforce portable coordinator rules for delegating work to subagents and collecting path-only returns.
disable-model-invocation: true
---

- Exit read-only planning mode upfront with a delegation-only plan before inspecting source files, logs, transcripts, or running web searches inline. When the next step needs synthesis or user decisions, return to planning mode once workers return their `.scratch/` report paths.
- Launch one fresh, built-in general subagent with file-write and web capabilities using a descriptive role label instead of defining custom one-off types or picking read-only or network-isolated subagents.
- Pass subagent playbooks and context files by path without reading them in the coordinator; read them only during inline fallback.
- Require workers to return only the exact written file path(s) with status recorded in the file header. Re-dispatch rather than accepting an inline dump if a write fails, and read the expected `.scratch/` path directly if a worker goes idle after a message delivery error.
- Fall back to inline execution only when already inside a subagent or when subagent delegation is unavailable on the active platform; never write worker `.scratch/` reports from inline coordinator work when delegation is available.
