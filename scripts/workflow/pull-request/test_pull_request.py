"""Unit tests for pull_request.py."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from collections.abc import Callable
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pull_request as pr
import workflow_runtime as wr


def _make_runtime(
    handler: Callable[[str, list[str], wr.WorkflowCommandOptions | None], wr.WorkflowCommandResult],
    *,
    files: dict[str, str] | None = None,
) -> tuple[pr.PullRequestRuntime, list[str], list[str]]:
    stdout: list[str] = []
    stderr: list[str] = []
    fmap = files or {}
    base = wr.WorkflowIoRuntime(handler, stdout.append, stderr.append, "/tmp")
    return (
        pr.PullRequestRuntime(
            base=base,
            file_exists=lambda p: p in fmap,
            read_text=lambda p: fmap[p],
            now_fn=lambda: 0.0,
            sleep_fn=lambda _ms: None,
        ),
        stdout,
        stderr,
    )


class PullRequestTests(unittest.TestCase):
    def test_parse_args_and_helpers(self) -> None:
        self.assertEqual(pr.parse_args(["--help"])["command"], "help")
        self.assertEqual(pr.parse_args(["-h"])["command"], "help")
        self.assertEqual(pr.parse_args(["create", "--help"])["command"], "help")
        self.assertEqual(
            pr.parse_args(["create", "--mode", "single", "--base", "main", "--title", "chore: x", "--body-file", "b.md", "--labels", "a, b", "--issue", "5", "--no-project", "--no-atomic", "--dry-run"])["command"],
            "create",
        )
        self.assertEqual(
            pr.parse_args(["create", "--mode", "stack", "--layer", "b1|t1|f1|l1", "--layer", "b2|t2|f2"])["mode"],
            "stack",
        )
        self.assertEqual(pr.parse_args(["context", "--base", "origin/main", "--issue", "2", "--json"])["json"], True)
        self.assertEqual(pr.parse_args(["update", "7", "--title", "chore: ok", "--body-file", "b.md", "--labels", "l", "--assign-self", "--dry-run"])["pr_number"], 7)
        self.assertEqual(pr.parse_args(["stack-ready", "3"])["target"], 3)
        self.assertEqual(pr.parse_args(["wait", "9", "--timeout", "10", "--interval", "2", "--settle", "0", "--comment-wait", "0"])["pr_number"], 9)

        for bad in (
            [],
            ["--bogus", "--help"],
            ["bogus"],
            ["create"],
            ["create", "--mode", "bad"],
            ["create", "--mode", "stack", "--layer", "a|b|c"],
            ["create", "--layer", "only-two|parts"],
            ["create", "--layer", "a||c"],
            ["create", "--issue", "0"],
            ["create", "--base"],
            ["create", "--unknown"],
            ["update"],
            ["update", "7"],
            ["stack-ready", "1", "2"],
            ["wait", "--settle", "abc"],
        ):
            with self.assertRaises(RuntimeError):
                pr.parse_args(bad)
        with self.assertRaisesRegex(
            RuntimeError,
            r'Expected "<branch>\|<title>\|<body-file>\[\|<labels-csv>\]"\.',
        ):
            pr.parse_args(["create", "--layer", "only-two|parts"])

        self.assertFalse(pr.are_all_paths_non_runtime([]))
        self.assertTrue(pr.are_all_paths_non_runtime(["docs/a.md", "README.md"]))
        self.assertTrue(
            pr.are_all_paths_non_runtime(
                ["turbo.json", ".fallowrc.json", "fallow-baselines/health-baseline.json"]
            )
        )
        self.assertFalse(pr.are_all_paths_non_runtime(["package.json"]))
        self.assertFalse(pr.are_all_paths_non_runtime(["bun.lock"]))
        self.assertFalse(pr.are_all_paths_non_runtime(["apps/cli/src/index.ts"]))
        self.assertEqual(pr.detect_issue_number(explicit_issue=9, body="Fixes #2", branch="3-x"), 9)
        self.assertEqual(pr.detect_issue_number(body="Fixes #2", branch="3-x"), 2)
        self.assertEqual(pr.detect_issue_number(branch="3-x"), 3)
        self.assertIsNone(pr.detect_issue_number(body="", branch="feat"))
        self.assertEqual(pr.parse_numstat("5\t1\ta.ts\n-\t-\timg.png\nbad\n")[0]["additions"], 5)
        self.assertEqual(pr.extract_stack_pr_numbers("[]"), [])
        self.assertEqual(pr.extract_stack_pr_numbers('{"branches":"bad"}'), [])
        self.assertEqual(pr.extract_stack_pr_numbers('{"branches":["bad",{"pr":{"number":12}},{"prNumber":13}]}'), [12, 13])

        # Default runtime wrapper exercises env merge and read/exists.
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "x.txt"
            p.write_text("ok", encoding="utf-8")
            rt_def = pr.create_default_runtime()
            self.assertTrue(rt_def.file_exists(str(p)))
            self.assertEqual(rt_def.read_text(str(p)), "ok")
            res = rt_def.exec(sys.executable, ["-c", "import os; print(os.environ.get('GH_STACK_NO_UPDATE_NOTIFIER'))"])
            self.assertEqual(res.stdout.strip(), "1")

    def test_title_validation_and_coderabbit_filters(self) -> None:
        ok = pr.validate_pr_title("chore(scripts): migrate helpers", pr_number=100, author="dev", changed_paths=["scripts/a.py"])
        self.assertTrue(ok["valid"])
        bad_rel = pr.validate_pr_title("feat(scripts): add helper", changed_paths=["docs/a.md"])
        self.assertFalse(bad_rel["valid"])
        self.assertIn("Release-triggering type", bad_rel["errors"][0])

        yaml_text = (
            "# comment\n"
            "language: en\n"
            "reviews:\n"
            "  path_filters:\n"
            '    - "!docs/**"\n'
            "    - '!site/.source/**'\n"
            "    - !tmp/** # inline\n"
            "  other: true\n"
            "chat:\n"
            "  auto: true\n"
        )
        filters = pr.parse_coderabbit_path_filters(yaml_text)
        self.assertEqual(filters, ["!docs/**", "!site/.source/**", "!tmp/**"])
        self.assertEqual(
            pr.count_coderabbit_selected_files(
                ["apps/a.ts", "docs/x.md", "tmp/y.txt", "bun.lock"], filters
            ),
            1,
        )
        self.assertEqual(
            pr.count_coderabbit_selected_files(
                ["src/a.ts", "docs/b.md", "other/c.ts"], ["src/*.ts", "docs/?.*"]
            ),
            2,
        )
        # Brace alternation, nested braces, empty alternatives, literal single-item braces, and character classes (negated classes exclude /).
        self.assertTrue(pr._matches_glob("scripts/**/*.{ts,py}", "scripts/a/b.ts"))
        self.assertTrue(pr._matches_glob("scripts/**/*.{ts,py}", "scripts/a.py"))
        self.assertFalse(pr._matches_glob("scripts/**/*.{ts,py}", "scripts/a.js"))
        self.assertTrue(pr._matches_glob("scripts/**/{a,{b,c}}.ts", "scripts/x/c.ts"))
        self.assertTrue(pr._matches_glob("a{,b}c", "ac"))
        self.assertTrue(pr._matches_glob("a{,b}c", "abc"))
        self.assertTrue(pr._matches_glob("scripts/**/*.[tj]s", "scripts/a/b.ts"))
        self.assertTrue(pr._matches_glob("scripts/**/*.[tj]s", "scripts/a/b.js"))
        self.assertFalse(pr._matches_glob("scripts/**/*.[tj]s", "scripts/a/b.ms"))
        self.assertTrue(pr._matches_glob("scripts/**/*.[!t]s", "scripts/a/b.js"))
        self.assertFalse(pr._matches_glob("scripts/**/*.[!t]s", "scripts/a/b.ts"))
        self.assertFalse(pr._matches_glob("scripts/**/*.[!t]s", "scripts/a/b.a/s"))
        self.assertTrue(pr._matches_glob("scripts/**/[^t]s", "scripts/a/js"))
        self.assertFalse(pr._matches_glob("scripts/**/[^t]s", "scripts/a/ts"))
        self.assertFalse(pr._matches_glob("a[!]b]c", "a]c"))
        self.assertTrue(pr._matches_glob("a[!]b]c", "axc"))
        self.assertTrue(pr._matches_glob(r"a\{b,c\}", "a{b,c}"))
        self.assertTrue(pr._matches_glob("a[b", "a[b"))
        self.assertTrue(pr._matches_glob("a{b,c", "a{b,c"))
        self.assertTrue(pr._matches_glob("a[!-a]z", "abz"))
        self.assertFalse(pr._matches_glob("a[!-a]z", "a-z"))
        self.assertFalse(pr._matches_glob("a[!-a]z", "aaz"))
        self.assertFalse(pr._matches_glob("a[!-a]z", "a/z"))
        self.assertTrue(pr._matches_glob("a[a-z]z", "amz"))
        self.assertTrue(pr._matches_glob("a{x}.ts", "a{x}.ts"))
        # Reversed ranges fail closed; double hyphens stay literal instead of forming bogus ranges.
        self.assertFalse(pr._matches_glob("a[z-a]z", "abz"))
        self.assertFalse(pr._matches_glob("a[z-a]z", "aaz"))
        self.assertFalse(pr._matches_glob("a[0--2]z", "a1z"))
        self.assertTrue(pr._matches_glob("a[0--2]z", "a0z"))
        self.assertTrue(pr._matches_glob("a[0--2]z", "a-z"))
        self.assertTrue(pr._matches_glob("a[0--2]z", "a2z"))
        self.assertFalse(pr._matches_glob("a[a--z]c", "amc"))
        self.assertTrue(pr._matches_glob("a[a--z]c", "aac"))
        self.assertTrue(pr._matches_glob("a[a--z]c", "a-c"))
        self.assertTrue(pr._matches_glob("a[a--z]c", "azc"))

    def test_context_create_update_stack_ready_and_wait(self) -> None:
        # Context (human + json + dirty + warnings + issue).
        ctx_pr_list_args: list[list[str]] = []

        def ctx_handler(cmd: str, args: list[str], _o: object = None) -> wr.WorkflowCommandResult:
            if cmd == "git" and args[:2] == ["status", "--short"]:
                return wr.WorkflowCommandResult(0, "M a.ts\n", "")
            if cmd == "git" and args[:2] == ["branch", "--show-current"]:
                return wr.WorkflowCommandResult(0, "42-feat\n", "")
            if cmd == "git" and args[:2] == ["diff", "--numstat"]:
                rows = "\n".join(f"100\t100\tfile{i}.ts" for i in range(105))
                return wr.WorkflowCommandResult(0, rows, "")
            if cmd == "git" and args[0] == "log":
                return wr.WorkflowCommandResult(0, "abc init\n", "")
            if cmd == "gh" and args[:2] == ["stack", "view"]:
                return wr.WorkflowCommandResult(0, '{"branches":[{"pr":{"number":42}}]}', "")
            if cmd == "gh" and args[:2] == ["pr", "list"]:
                ctx_pr_list_args.append(args)
                return wr.WorkflowCommandResult(
                    0,
                    '[{"number":42,"title":"T","state":"OPEN","url":"https://u","headRefOid":"abcdef1234567890"}]',
                    "",
                )
            if cmd == "gh" and args[:2] == ["issue", "view"]:
                return wr.WorkflowCommandResult(0, '{"number":42,"title":"I","state":"OPEN","url":"https://i","comments":[]}', "")
            if cmd == "gh" and any("/parent" in a for a in args):
                return wr.WorkflowCommandResult(1, "", "HTTP 404")
            return wr.WorkflowCommandResult(0, "[]", "")

        rt_ctx, out_ctx, _ = _make_runtime(ctx_handler, files={".coderabbit.yaml": "reviews:\n  path_filters: []\n"})
        self.assertEqual(pr.run_pull_request_cli(["context"], rt_ctx), 0)
        out_ctx_json: list[str] = []
        rt_ctx_j = pr.PullRequestRuntime(
            base=wr.WorkflowIoRuntime(ctx_handler, out_ctx_json.append, lambda _m: None, "/tmp"),
            file_exists=lambda p: p == ".coderabbit.yaml",
            read_text=lambda _p: "reviews:\n  path_filters: []\n",
            now_fn=lambda: 0.0,
            sleep_fn=lambda _ms: None,
        )
        self.assertEqual(pr.run_pull_request_cli(["context", "--json"], rt_ctx_j), 0)
        self.assertIn("WARNING: CodeRabbit-selected files", "\n".join(out_ctx))
        self.assertIn("Open PR: #42 [OPEN] T (https://u) [head abcdef1]", "\n".join(out_ctx))
        self.assertIn("headRefOid", ctx_pr_list_args[0][ctx_pr_list_args[0].index("--json") + 1].split(","))
        ctx_payload = json.loads("\n".join(out_ctx_json))
        self.assertEqual(ctx_payload["openPr"]["headRefOid"], "abcdef1234567890")

        # Single create dry-run & live + verify failure + dirty tree failure.
        def create_handler(cmd: str, args: list[str], _o: object = None) -> wr.WorkflowCommandResult:
            if cmd == "git" and args[:2] == ["status", "--short"]:
                return wr.WorkflowCommandResult(0, "", "")
            if cmd == "git" and args[:2] == ["branch", "--show-current"]:
                return wr.WorkflowCommandResult(0, "b2\n", "")
            if cmd == "git" and args[:2] == ["diff", "--numstat"]:
                return wr.WorkflowCommandResult(0, "1\t0\tapps/a.ts\n", "")
            if cmd == "gh" and args[:2] == ["pr", "create"]:
                return wr.WorkflowCommandResult(0, "https://github.com/o/r/pull/99\n", "")
            if cmd == "gh" and args[:2] == ["stack", "view"]:
                return wr.WorkflowCommandResult(0, '{"branches":[{"pr":{"number":11}},{"pr":{"number":12}}]}', "")
            if cmd == "gh" and args[:2] == ["auth", "status"]:
                return wr.WorkflowCommandResult(0, "Token scopes: 'project'", "")
            if cmd == "gh" and args[:2] == ["api", "user"]:
                return wr.WorkflowCommandResult(0, "dev\n", "")
            if cmd == "gh" and "graphql" in args:
                return wr.WorkflowCommandResult(
                    0,
                    '{"data":{"repository":{"planningStatuses":{"nodes":[]},"projectsV2":{"nodes":[{"id":"PVT","number":8,"title":"DevTools","closed":false,"field":{"id":"F","options":[{"id":"O_REV","name":"In Review"}]}}]},"issue":{"id":"I","number":5,"state":"OPEN","projectItems":{"nodes":[{"id":"PI","project":{"id":"PVT"}}]}}}}}',
                    "",
                )
            return wr.WorkflowCommandResult(0, "https://github.com/o/r.git\n" if cmd == "git" and args[:2] == ["remote", "get-url"] else "ok", "")

        rt_c, out_c, _ = _make_runtime(create_handler, files={"b.md": "Closes #5", "b2.md": "layer2"})
        self.assertEqual(pr.run_pull_request_cli(["create", "--title", "feat(core): add x", "--body-file", "b.md", "--dry-run"], rt_c), 0)
        self.assertEqual(pr.run_pull_request_cli(["create", "--title", "feat(core): add x", "--body-file", "b.md", "--labels", "enhancement"], rt_c), 0)
        self.assertIn("https://github.com/o/r/pull/99", "\n".join(out_c))

        # Stack create dry-run & live.
        self.assertEqual(
            pr.run_pull_request_cli(
                ["create", "--mode", "stack", "--layer", "b1|feat(core): one|b.md|a", "--layer", "b2|feat(core): two|b2.md|b", "--dry-run"],
                rt_c,
            ),
            0,
        )
        self.assertEqual(
            pr.run_pull_request_cli(
                ["create", "--mode", "stack", "--layer", "b1|feat(core): one|b.md|a", "--layer", "b2|feat(core): two|b2.md|b"],
                rt_c,
            ),
            0,
        )
        self.assertIn("Opened stack PR #12", "\n".join(out_c))

        # Single create delegates verification to pre-push, passes BASE_REF, and preserves stdout+stderr on push failure.
        single_calls: list[tuple[str, list[str], dict[str, str | None] | None]] = []

        def push_fail_handler(
            cmd: str, args: list[str], opts: wr.WorkflowCommandOptions | None = None
        ) -> wr.WorkflowCommandResult:
            single_calls.append((cmd, args, opts.env if opts is not None else None))
            if cmd == "git" and args[:2] == ["push", "-u"]:
                return wr.WorkflowCommandResult(1, "check stdout details", "pre-push stderr details")
            return create_handler(cmd, args, opts)

        rt_vf, _, err_vf = _make_runtime(push_fail_handler, files={"b.md": "ok"})
        self.assertEqual(pr.run_pull_request_cli(["create", "--title", "feat(core): add x", "--body-file", "b.md"], rt_vf), 1)
        self.assertFalse(any(cmd == "bun" for cmd, _, _ in single_calls))
        push_envs = [env for cmd, args, env in single_calls if cmd == "git" and args[:2] == ["push", "-u"]]
        self.assertEqual(push_envs, [{"BASE_REF": "origin/main"}])
        self.assertFalse(any(cmd == "gh" and args[:2] == ["pr", "create"] for cmd, args, _ in single_calls))
        self.assertIn("pre-push stderr details", err_vf[-1])
        self.assertIn("check stdout details", err_vf[-1])

        # Update dry-run & live & errors.
        self.assertEqual(pr.run_pull_request_cli(["update", "7", "--title", "chore: clean", "--body-file", "b.md", "--labels", "a", "--assign-self", "--dry-run"], rt_c), 0)
        self.assertEqual(pr.run_pull_request_cli(["update", "7", "--title", "chore: clean", "--body-file", "b.md", "--labels", "a", "--assign-self"], rt_c), 0)
        self.assertEqual(pr.run_pull_request_cli(["update", "7", "--title", "BAD"], rt_c), 1)
        self.assertEqual(pr.run_pull_request_cli(["update", "7", "--body-file", "missing.md"], rt_c), 1)

        # Stack-ready (approved green, unready, collision, missing target).
        def sr_handler(_c: str, args: list[str], _o: object = None) -> wr.WorkflowCommandResult:
            if args[:2] == ["stack", "view"]:
                return wr.WorkflowCommandResult(0, '{"branches":[{"pr":{"number":11}},{"pr":{"number":12}}]}', "")
            if any("stacks" in a for a in args):
                return wr.WorkflowCommandResult(0, '[{"number":1,"open":true,"pull_requests":[{"number":11}]},{"number":2,"open":true,"pull_requests":[{"number":99}]}]', "")
            if args[:2] == ["pr", "view"]:
                return wr.WorkflowCommandResult(0, '{"number":11,"title":"L1","headRefOid":"abc","reviewDecision":"APPROVED","state":"OPEN"}', "")
            if "graphql" in args:
                return wr.WorkflowCommandResult(0, '{"data":{"repository":{"pullRequest":{"reviewThreads":{"nodes":[]}}}}}', "")
            if any("check-runs" in a for a in args):
                return wr.WorkflowCommandResult(0, '{"check_runs":[{"status":"completed","conclusion":"success"}]}', "")
            return wr.WorkflowCommandResult(0, "", "")

        rt_sr, _out_sr, err_sr = _make_runtime(sr_handler)
        self.assertEqual(pr.run_pull_request_cli(["stack-ready", "11"], rt_sr), 0)
        self.assertEqual(pr.run_pull_request_cli(["stack-ready", "2"], rt_sr), 1)
        self.assertIn("COLLISION WARNING", err_sr[-1])
        self.assertEqual(pr.run_pull_request_cli(["stack-ready", "999"], rt_sr), 1)
        self.assertIn("not in the current stack", err_sr[-1])

        # Wait command passthrough (instant green with 0 pending/failed checks).
        rt_w, _, _ = _make_runtime(lambda _c, _a, _o=None: wr.WorkflowCommandResult(0, '{"number":5,"headRefOid":"a"}', ""))
        self.assertEqual(pr.run_pull_request_cli(["wait", "5", "--timeout", "1", "--settle", "0"], rt_w), 0)

        # Cover remaining pull_request branches.
        self.assertIn("Usage:", pr.format_usage())
        self.assertEqual(pr._read_lines(wr.WorkflowCommandResult(1, "x\n", ""), True), [])
        self.assertIsNone(pr._parse_open_pr_list(""))
        self.assertIsNone(pr._parse_open_pr_list("[]"))
        self.assertEqual(pr._summarize_check_runs(""), "none")
        pr.run_pull_request_cli(["--help"], rt_w)
        res_env = pr.create_default_runtime().exec(
            sys.executable,
            ["-c", "import os; print(os.environ.get('EXTRA_VAR'))"],
            wr.WorkflowCommandOptions(env={"EXTRA_VAR": "yes"}),
        )
        self.assertEqual(res_env.stdout.strip(), "yes")

        # Clean context with no open PR and no linked issue.
        def clean_ctx(cmd: str, args: list[str], _o: object = None) -> wr.WorkflowCommandResult:
            if cmd == "git" and args[:2] == ["branch", "--show-current"]:
                return wr.WorkflowCommandResult(0, "plain\n", "")
            if cmd == "git" and args[:2] == ["diff", "--numstat"]:
                return wr.WorkflowCommandResult(0, "1\t0\ta.ts\n", "")
            if cmd == "gh" and args[:2] == ["pr", "list"]:
                return wr.WorkflowCommandResult(0, "[]", "")
            return wr.WorkflowCommandResult(0, "", "")

        rt_cc, out_cc, _ = _make_runtime(clean_ctx)
        self.assertEqual(pr.run_pull_request_cli(["context"], rt_cc), 0)
        self.assertIn("Status: clean", "\n".join(out_cc))
        self.assertIn("Open PR: none", "\n".join(out_cc))
        self.assertIn("Linked issue: none", "\n".join(out_cc))

        # Dirty create (dry-run warns, live fails), bad title, missing body, numstat failure, stack >3 warning, layer errors.
        rt_dirty, out_d, err_d = _make_runtime(
            lambda c, a, o=None: wr.WorkflowCommandResult(0, "M x\n", "")
            if c == "git" and a[:2] == ["status", "--short"]
            else (wr.WorkflowCommandResult(0, "\n".join(f"1\t0\tf{i}.ts" for i in range(105)), "") if c == "git" and a[:2] == ["diff", "--numstat"] else create_handler(c, a, o)),
            files={"b.md": "ok"},
        )
        self.assertEqual(pr.run_pull_request_cli(["create", "--title", "feat(core): x", "--body-file", "b.md", "--dry-run"], rt_dirty), 0)
        self.assertIn("uncommitted changes", "\n".join(out_d))
        self.assertEqual(pr.run_pull_request_cli(["create", "--title", "feat(core): x", "--body-file", "b.md"], rt_dirty), 1)
        self.assertIn("Commit or stash", err_d[-1])

        rt_df, _, err_df = _make_runtime(
            lambda _c, a, _o=None: wr.WorkflowCommandResult(1, "", "bad ref") if a[:2] == ["diff", "--numstat"] else wr.WorkflowCommandResult(0, "", ""),
            files={"b.md": "ok"},
        )
        self.assertEqual(pr.run_pull_request_cli(["create", "--title", "feat(core): x", "--body-file", "b.md"], rt_df), 1)
        self.assertIn("Failed to diff", err_df[-1])

        self.assertEqual(pr.run_pull_request_cli(["create", "--title", "BAD", "--body-file", "b.md"], rt_c), 1)
        self.assertEqual(pr.run_pull_request_cli(["create", "--title", "feat(core): ok", "--body-file", "nope.md"], rt_c), 1)

        # Stack edge cases (>3 layers warning, diff fail, bad layer title, missing layer body, wrong branch, mismatched PR count).
        four_layers = ["--layer", "b1|feat(core): 1|b.md|a", "--layer", "b2|feat(core): 2|b.md|a", "--layer", "b3|feat(core): 3|b.md|a", "--layer", "b4|feat(core): 4|b.md|a"]
        rt_s4, out_s4, _ = _make_runtime(create_handler, files={"b.md": "Closes #5"})
        self.assertEqual(pr.run_pull_request_cli(["create", "--mode", "stack", *four_layers, "--dry-run"], rt_s4), 0)
        self.assertIn("WARNING: Stack has 4 layers", "\n".join(out_s4))
        self.assertEqual(pr.run_pull_request_cli(["create", "--mode", "stack", *four_layers], rt_s4), 1)  # wrong top branch

        rt_s_bad, _, _ = _make_runtime(
            lambda c, a, o=None: wr.WorkflowCommandResult(1, "", "nope")
            if c == "git" and a[:2] == ["diff", "--numstat"] and "b1...b2" in a
            else create_handler(c, a, o),
            files={"b.md": "ok"},
        )
        self.assertEqual(pr.run_pull_request_cli(["create", "--mode", "stack", "--layer", "b1|feat(core): 1|b.md|a", "--layer", "b2|feat(core): 2|b.md|a"], rt_s_bad), 1)
        self.assertEqual(pr.run_pull_request_cli(["create", "--mode", "stack", "--layer", "b1|BAD|b.md|a", "--layer", "b2|feat(core): 2|b.md|a"], rt_c), 1)
        self.assertEqual(pr.run_pull_request_cli(["create", "--mode", "stack", "--layer", "b1|feat(core): 1|missing.md|a", "--layer", "b2|feat(core): 2|b.md|a"], rt_c), 1)

        rt_s_mm, _, _ = _make_runtime(
            lambda c, a, o=None: wr.WorkflowCommandResult(0, '{"branches":[{"pr":{"number":1}}]}', "")
            if c == "gh" and a[:2] == ["stack", "view"]
            else create_handler(c, a, o),
            files={"b.md": "ok"},
        )
        self.assertEqual(pr.run_pull_request_cli(["create", "--mode", "stack", "--layer", "b1|feat(core): 1|b.md|a", "--layer", "b2|feat(core): 2|b.md|a"], rt_s_mm), 1)

        # Stack-ready: empty stack, merged row skipped, unready row sets exit 1.
        rt_empty_s, _, _ = _make_runtime(lambda _c, _a, _o=None: wr.WorkflowCommandResult(0, '{"branches":[]}', ""))
        self.assertEqual(pr.run_pull_request_cli(["stack-ready"], rt_empty_s), 1)

        def unready_sr(_c: str, args: list[str], _o: object = None) -> wr.WorkflowCommandResult:
            if args[:2] == ["stack", "view"]:
                return wr.WorkflowCommandResult(0, '{"branches":[{"pr":{"number":1}},{"pr":{"number":2}}]}', "")
            if args[:2] == ["pr", "view"] and "1" in args:
                return wr.WorkflowCommandResult(0, '{"number":1,"state":"MERGED"}', "")
            if args[:2] == ["pr", "view"]:
                return wr.WorkflowCommandResult(0, '{"number":2,"title":"L2","headRefOid":"a","reviewDecision":"","state":"OPEN"}', "")
            if "graphql" in args:
                return wr.WorkflowCommandResult(0, '{"data":{"repository":{"pullRequest":{"reviewThreads":{"nodes":[{"isResolved":false}]}}}}}', "")
            return wr.WorkflowCommandResult(0, '{"check_runs":[]}', "")

        rt_usr, _, _ = _make_runtime(unready_sr)
        self.assertEqual(pr.run_pull_request_cli(["stack-ready"], rt_usr), 1)

        # _sync_issue_project with no_project=True returns immediately.
        pr._sync_issue_project(rt_c, 5, True, False)

        # Stack create with issue keyword in top layer triggers _sync_issue_project.
        rt_sc, _, _ = _make_runtime(create_handler, files={"b.md": "ok", "b2.md": "Closes #5"})
        self.assertEqual(pr.run_pull_request_cli(["create", "--mode", "stack", "--layer", "b1|feat(core): 1|b.md|a", "--layer", "b2|feat(core): 2|b2.md|b"], rt_sc), 0)

        # Stack create runs native pre-push once before gh stack init and suppresses hooks on submit (preserving GIT_CONFIG_COUNT).
        stack_ok_calls: list[tuple[str, list[str], dict[str, str | None] | None]] = []

        def stack_ok_handler(
            cmd: str, args: list[str], opts: wr.WorkflowCommandOptions | None = None
        ) -> wr.WorkflowCommandResult:
            stack_ok_calls.append((cmd, args, opts.env if opts is not None else None))
            return create_handler(cmd, args, opts)

        rt_sok, out_sok, _ = _make_runtime(stack_ok_handler, files={"b.md": "ok", "b2.md": "ok"})
        with patch.dict(
            os.environ,
            {
                "GIT_CONFIG_COUNT": "2",
                "GIT_CONFIG_KEY_0": "a.b",
                "GIT_CONFIG_VALUE_0": "1",
                "GIT_CONFIG_KEY_1": "c.d",
                "GIT_CONFIG_VALUE_1": "2",
            },
            clear=False,
        ):
            self.assertEqual(
                pr.run_pull_request_cli(
                    [
                        "create",
                        "--mode",
                        "stack",
                        "--base",
                        "release",
                        "--layer",
                        "b1|feat(core): 1|b.md|a",
                        "--layer",
                        "b2|feat(core): 2|b2.md|b",
                    ],
                    rt_sok,
                ),
                0,
            )
        hook_idxs = [
            i for i, (c, a, _) in enumerate(stack_ok_calls) if c == "git" and a == ["hook", "run", "--ignore-missing", "pre-push"]
        ]
        init_idxs = [i for i, (c, a, _) in enumerate(stack_ok_calls) if c == "gh" and a[:2] == ["stack", "init"]]
        submit_calls = [(c, a, e) for c, a, e in stack_ok_calls if c == "gh" and a[:2] == ["stack", "submit"]]
        self.assertEqual(len(hook_idxs), 1)
        self.assertEqual(len(init_idxs), 1)
        self.assertLess(hook_idxs[0], init_idxs[0])
        self.assertEqual(stack_ok_calls[hook_idxs[0]][2], {"BASE_REF": "origin/release"})
        expected_no_hooks = {
            "BASE_REF": "origin/release",
            "GIT_CONFIG_COUNT": "3",
            "GIT_CONFIG_KEY_2": "core.hooksPath",
            "GIT_CONFIG_VALUE_2": "/dev/null",
        }
        self.assertEqual([e for _, _, e in submit_calls], [expected_no_hooks, expected_no_hooks])
        self.assertIn("--open", submit_calls[1][1])
        self.assertIn("Opened stack PR #12", "\n".join(out_sok))

        # Invalid GIT_CONFIG_COUNT fails loudly before gh stack submit.
        rt_bad_cfg, _, err_bad_cfg = _make_runtime(create_handler, files={"b.md": "ok", "b2.md": "ok"})
        with patch.dict(os.environ, {"GIT_CONFIG_COUNT": "abc"}, clear=False):
            self.assertEqual(
                pr.run_pull_request_cli(
                    ["create", "--mode", "stack", "--layer", "b1|feat(core): 1|b.md|a", "--layer", "b2|feat(core): 2|b2.md|b"],
                    rt_bad_cfg,
                ),
                1,
            )
        self.assertIn("GIT_CONFIG_COUNT", err_bad_cfg[-1])

        # Stack create delegates verification to pre-push, passes BASE_REF, and halts before gh stack init on hook failure.
        stack_calls: list[tuple[str, list[str], dict[str, str | None] | None]] = []

        def stack_fail_handler(
            cmd: str, args: list[str], opts: wr.WorkflowCommandOptions | None = None
        ) -> wr.WorkflowCommandResult:
            stack_calls.append((cmd, args, opts.env if opts is not None else None))
            if cmd == "git" and args == ["hook", "run", "--ignore-missing", "pre-push"]:
                return wr.WorkflowCommandResult(1, "stack stdout failure", "stack stderr failure")
            return create_handler(cmd, args, opts)

        rt_svf, _, err_svf = _make_runtime(stack_fail_handler, files={"b.md": "ok", "b2.md": "ok"})
        with patch.dict(os.environ, {"GIT_CONFIG_COUNT": ""}, clear=False):
            self.assertEqual(
                pr.run_pull_request_cli(
                    ["create", "--mode", "stack", "--layer", "b1|feat(core): 1|b.md|a", "--layer", "b2|feat(core): 2|b2.md|b"],
                    rt_svf,
                ),
                1,
            )
        self.assertFalse(any(cmd == "bun" for cmd, _, _ in stack_calls))
        hook_envs = [env for cmd, args, env in stack_calls if cmd == "git" and args[:2] == ["hook", "run"]]
        self.assertEqual(hook_envs, [{"BASE_REF": "origin/main"}])
        self.assertFalse(any(cmd == "gh" and args[:2] == ["stack", "init"] for cmd, args, _ in stack_calls))
        self.assertFalse(any(cmd == "gh" and args[:2] == ["stack", "submit"] for cmd, args, _ in stack_calls))
        self.assertFalse(any(cmd == "gh" and args[:2] == ["stack", "view"] for cmd, args, _ in stack_calls))
        self.assertIn("stack stderr failure", err_svf[-1])
        self.assertIn("stack stdout failure", err_svf[-1])

    def test_stack_ready_retries_transient_502_and_usage_omits_exit_4(self) -> None:
        usage = pr.format_usage()
        self.assertNotIn("4 (awaiting-human)", usage)
        self.assertIn("0 (green or awaiting-human)", usage)
        self.assertIn("[|<labels-csv>]", usage)
        self.assertIn("502/503/504", usage)
        self.assertNotIn("chromatic.com", usage)
        self.assertNotIn("UI Review", usage)
        self.assertNotIn("UI Tests", usage)
        self.assertIn("Warnings:", usage)
        self.assertIn("only if unconfirmed awaiting-reviewer threads time out", usage)
        self.assertIn("Next action:", usage)
        self.assertIn("Awaiting human action:", usage)
        self.assertIn("THUMBS_UP", usage)
        self.assertIn("100", usage)
        gql_calls = {"n": 0}
        sleeps: list[float] = []

        def flaky_sr(_c: str, args: list[str], _o: object = None) -> wr.WorkflowCommandResult:
            if args[:2] == ["stack", "view"]:
                return wr.WorkflowCommandResult(0, '{"branches":[{"pr":{"number":11}}]}', "")
            if args[:2] == ["pr", "view"]:
                return wr.WorkflowCommandResult(0, '{"number":11,"title":"L1","headRefOid":"abc","reviewDecision":"APPROVED","state":"OPEN"}', "")
            if "graphql" in args:
                gql_calls["n"] += 1
                if gql_calls["n"] == 1:
                    return wr.WorkflowCommandResult(1, "", "gh: HTTP 502 Bad Gateway")
                return wr.WorkflowCommandResult(0, '{"data":{"repository":{"pullRequest":{"reviewThreads":{"nodes":[]}}}}}', "")
            if any("check-runs" in a for a in args):
                return wr.WorkflowCommandResult(0, '{"check_runs":[{"status":"completed","conclusion":"success"}]}', "")
            return wr.WorkflowCommandResult(0, "", "")

        rt, _, _ = _make_runtime(flaky_sr)
        rt.sleep_fn = sleeps.append
        self.assertEqual(pr.run_pull_request_cli(["stack-ready"], rt), 0)
        self.assertEqual(gql_calls["n"], 2)
        self.assertEqual(sleeps, [1000.0])


if __name__ == "__main__":
    unittest.main()
