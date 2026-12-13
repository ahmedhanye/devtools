# Skill format

Skill-specific rules for [`writing-for-agents`](SKILL.md), covering `SKILL.md` frontmatter, invocation modes, optional `agents/openai.yaml`, skill splitting, and bundled scripts.

## Frontmatter requirements

Every `.agents/skills/<name>/SKILL.md` must start with a YAML frontmatter block delimited by `---`.

- **`name`.** Required string that must match the `<name>` directory name for all repository and custom skills.
- **`description`.** Required string; the Agent Skills spec allows 1 to 1,024 characters (check the repository's agent-governance lint config for any stricter minimum). Follow the context-pointer rules in `SKILL.md` for model-invoked descriptions, and quote any description that contains a colon so YAML parsing succeeds.
- **`disable-model-invocation`.** Optional client-extension boolean (outside core Agent Skills spec fields) that hides the skill's trigger description from model context in supporting platforms.
- **`argument-hint`.** Optional client-extension string (outside core Agent Skills spec fields) displaying expected parameter placeholders in `/` command autocomplete menus, such as `"[issue-number]"`.
- **Optional spec fields.** `license`, `compatibility`, `metadata`, and `allowed-tools` are core Agent Skills specification fields.

## Invocation modes

Choose between model invocation and user invocation based on who triggers the skill.

- **Model-invoked skills.** Omit `disable-model-invocation`. Both the agent and the user can invoke the skill, and other skills can reference it. Write `description` using the context-pointer rules in `SKILL.md`. A model-invoked skill can also hold shared rules that multiple skills consult.
- **User-invoked skills.** Set `disable-model-invocation: true`. Only the user typing `/<name>` can invoke the skill, avoiding model auto-selection in supporting platforms. Write a concise one-sentence `description` for the human without `Use when...` trigger branches.
- **Shared reference.** Two user-invoked skills cannot invoke each other automatically by name. Either model-invoked or user-invoked skills may link directly to a sibling `SKILL.md` file when referencing its rules directly, or place shared rules in a standalone Markdown file or a model-invoked skill that both skills link to.

## Optional `agents/openai.yaml`

OpenAI Codex supports an optional `agents/openai.yaml` manifest alongside `SKILL.md` for `interface` UI metadata such as `display_name` and `short_description`, and `policy.allow_implicit_invocation: false` as Codex's equivalent of `disable-model-invocation: true`. Other platforms ignore `agents/openai.yaml`.

## Splitting by invocation and router skills

- **Split by invocation.** Extract a separate model-invoked skill only when a distinct trigger phrase in user prompts or another skill needs to load that material independently. Every new model-invoked skill adds permanent context load through its `description`.
- **Router skills.** When many user-invoked skills accumulate, create one user-invoked router skill that lists the related skills and when to run each so the human only remembers one entry point.

## Artifact and subagent contracts

Link the shared output contracts instead of repeating formatting or return rules inside individual skills:

- **Human-facing session artifacts.** Link [human-report](../human-report/SKILL.md) and specify only the canonical `<skill>_<slug>.md` filename plus sections unique to the skill.
- **Agent-facing `.scratch/` files and subagent returns.** Link [agent-notes](../agent-notes/SKILL.md) and specify only the `.scratch/<skill>/...` target path plus any unique required fields. Document explicit exceptions only for subagents that return inline digests without writing a file.

## Bundled scripts in `scripts/`

Place deterministic validation, lookup, or transformation logic in `.agents/skills/<name>/scripts/` so the agent executes the script via CLI without loading implementation code into the context window.

- **Executable permissions.** Include a portable shebang such as `#!/usr/bin/env bash` and mark the file executable with `chmod +x`.
- **Non-interactive CLI.** Accept explicit file or flag arguments and exit `0` on success or non-zero with actionable error messages on failure. Never prompt for interactive TTY input.
- **Documented invocation.** Show the exact command line and expected exit code inside `SKILL.md`.
