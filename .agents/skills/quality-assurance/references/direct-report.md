# QA direct report layout

Write `qa_<slug>.md` following [human-report](../../human-report/SKILL.md) with these single-layer QA sections:

- **Overall verdict.** `Pass`, `Pass with notes`, or `Action required`.
- **Scorecard table.** One row per lens that ran (`Lens`, `Verdict`, `Checks`, `Proven issues`, `Second-look hints`).
- **Proven issues (optional).** Deduplicated confirmed defects and gaps.
- **Human checks needed (optional).** Copy-pasteable `- [ ]` manual verification checklist (UI, visual, accessibility, or smoke checks automated tools cannot verify).
- **FYI / deferred (optional).** Collapsed `<details>` block containing `Worth a second look` hints and links to every `<out_dir>/<lens>-testing.md` file.
