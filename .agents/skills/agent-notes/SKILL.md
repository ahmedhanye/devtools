---
name: agent-notes
description: Format token-dense Markdown working files under .scratch/ for agents and enforce path-only subagent returns.
disable-model-invocation: true
---

# Agent notes

Format working Markdown files written under `.scratch/` for downstream agents and keep coordinator context clean.

## Storage and naming

- Write under `.scratch/<skill>/<slug>.md`, or `.scratch/<skill>/<timestamp>-<slug>/` for multi-file runs.
- Use UTC `YYYY-MM-DDTHH-MM-SSZ` for all timestamped filenames and directories.

## Telegraphic Markdown format

- **Compact metadata header.** Open with a short metadata block covering `topic`, `date`, `scope`, and `status` (`complete`, `blocked`, or `partial`).
- **Tables and fragments over prose.** Prefer compact tables, key-value lines, and short telegraphic bullets over narrative paragraphs.
- **No decorative fluff.** Omit conversational openers, filler, decorative GFM alerts, and ASCII diagrams.

## Pointers and size ceiling

- **Repository-relative paths.** Cite tracked files with repository-relative `path:line` anchors instead of ephemeral absolute paths or `file://` worktree URIs.
- **Single source of truth.** Never copy content already captured in specs, plans, ADRs, issues, commits, or other `.scratch/` files. Reference them by path or URL instead.
- **Compact size target.** Keep each file under 20 KB (roughly 5,000 tokens) so downstream coordinators read the full note in one call without truncation.

## Subagent dispatch and path-only return

- **Write-capable subagents.** Always dispatch a write-capable subagent (never a read-only subagent) when the subagent must write a `.scratch/` file.
- **Path-only return.** Any subagent that writes a `.scratch/` file returns only the exact path or paths of the file(s) created, with zero inline summary, status commentary, or prose. Record completion, blocker, or failure status in the file header for the coordinator to read.
- **Failure recovery.** If a subagent fails to write its target file, re-dispatch a write-capable subagent instead of accepting an inline dump.
