"""Unit tests for issue_helper.py."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from collections.abc import Callable
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import issue_helper as ih
import workflow_runtime as wr


def _make_runtime(
    handler: Callable[[str, list[str]], wr.WorkflowCommandResult],
    *,
    files: dict[str, str | None] | None = None,
) -> tuple[ih.IssueHelperRuntime, list[str], list[str]]:
    stdout: list[str] = []
    stderr: list[str] = []
    fmap = files or {}
    base = wr.WorkflowIoRuntime(
        lambda c, a, _o=None: handler(c, a), stdout.append, stderr.append, "/tmp"
    )
    return (
        ih.IssueHelperRuntime(
            base=base,
            is_readable_file=lambda p: fmap.get(p) is not None,
            read_text_file=lambda p: fmap.get(p),
        ),
        stdout,
        stderr,
    )


class IssueHelperTests(unittest.TestCase):
    def test_parse_args_all_subcommands_and_errors(self) -> None:
        self.assertTrue(ih.parse_args(["--help"])["help"])
        usage = ih.format_usage()
        for expected in (
            "unrecognized",
            "Feature",
            "milestone",
            '"none"',
            "gh 2.46.0",
        ):
            self.assertIn(expected, usage)
        self.assertEqual(ih.parse_args(["inspect", "12"])["issue_number"], 12)
        self.assertEqual(ih.parse_args(["meta"]), {"command": "meta", "json": False, "help": False})
        self.assertEqual(ih.parse_args(["meta", "--json"])["json"], True)
        self.assertEqual(
            ih.parse_args(["create", "--title", "Add foo", "--type", "Task", "--label", "a", "--milestone", "v1", "--body-file", "b.md", "--dry-run"])["command"],
            "create",
        )
        self.assertEqual(
            ih.parse_args(["edit", "5", "--title", "New", "--body-file", "b.md", "--add-label", "a", "--remove-label", "b", "--milestone", "none", "--dry-run"])["command"],
            "edit",
        )
        self.assertEqual(
            ih.parse_args(["comment", "5", "--body", "hi", "--dry-run"])["command"],
            "comment",
        )
        self.assertEqual(
            ih.parse_args(["close", "5", "--reason", "not_planned", "--comment", "bye", "--dry-run"])["command"],
            "close",
        )
        self.assertEqual(ih.parse_args(["apply", "m.json", "--dry-run"])["command"], "apply")
        self.assertEqual(ih.parse_args(["link-sub", "1", "2", "--dry-run"])["command"], "link-sub")
        self.assertEqual(ih.parse_args(["link-blocker", "2", "1"])["command"], "link-blocker")

        for bad in (
            [],
            ["unknown"],
            ["inspect"],
            ["inspect", "bad"],
            ["inspect", "1", "2"],
            ["meta", "--bad"],
            ["create", "--title", "x"],
            ["create", "--title", "x", "--type", "Epic", "--label", "a", "--body-file", "b.md"],
            ["create", "--title", "[Spec] bad", "--type", "Task", "--label", "a", "--body-file", "b.md"],
            ["create", "--bad"],
            ["edit", "bad"],
            ["edit", "1"],
            ["edit", "1", "--title", "  "],
            ["edit", "1", "--title"],
            ["edit", "1", "--bad"],
            ["comment", "1", "extra"],
            ["comment", "1", "--body", "a", "--body-file", "b"],
            ["close", "1", "--comment", "  "],
            ["close", "1", "--reason", "wontfix"],
            ["close", "1", "--bad"],
            ["apply"],
            ["apply", "m.json", "extra"],
            ["link-sub", "bad", "2"],
        ):
            with self.assertRaises(RuntimeError):
                ih.parse_args(bad)

        with self.assertRaisesRegex(
            RuntimeError, r"unknown argument for meta: --bogus"
        ):
            ih.parse_args(["meta", "--json", "--bogus"])

        with tempfile.TemporaryDirectory() as tmp:
            f = Path(tmp) / "a.txt"
            f.write_text("hi", encoding="utf-8")
            rt = ih.create_default_runtime()
            self.assertTrue(rt.is_readable_file(str(f)))
            self.assertEqual(rt.read_text_file(str(f)), "hi")

    def test_inspect_and_meta(self) -> None:
        def pr_handler(_c: str, args: list[str]) -> wr.WorkflowCommandResult:
            if args[:2] == ["pr", "view"]:
                return wr.WorkflowCommandResult(0, '{"number":9,"title":"PR","state":"OPEN","url":"https://u"}', "")
            return wr.WorkflowCommandResult(1, "", "")

        rt_pr, out_pr, _ = _make_runtime(pr_handler)
        self.assertEqual(ih.run_issue_helper_cli(["inspect", "9"], rt_pr), 0)
        self.assertIn("PR #9 [OPEN]", out_pr[0])

        # Issue inspect with parent, sub-issues, blockers, comments.
        def issue_handler(_c: str, args: list[str]) -> wr.WorkflowCommandResult:
            if args[:2] == ["pr", "view"]:
                return wr.WorkflowCommandResult(1, "", "not a pr")
            if args[:2] == ["issue", "view"]:
                return wr.WorkflowCommandResult(
                    0,
                    json.dumps(
                        {
                            "number": 10,
                            "title": "T",
                            "state": "OPEN",
                            "url": "https://u",
                            "labels": [{"name": "bug"}],
                            "assignees": [{"login": "dev"}],
                            "body": "desc",
                            "comments": [{"author": {"login": "a"}, "createdAt": "now", "body": "l1\nl2"}],
                        }
                    ),
                    "",
                )
            if any("/parent" in a for a in args):
                return wr.WorkflowCommandResult(0, '{"number":1,"title":"Spec"}', "")
            if any("sub_issues" in a for a in args):
                return wr.WorkflowCommandResult(0, '[{"number":11,"state":"open","title":"Sub"}]', "")
            if any("blocked_by" in a for a in args):
                return wr.WorkflowCommandResult(0, '{"number":2,"state":"OPEN","title":"Blk"}\n', "")
            return wr.WorkflowCommandResult(0, "", "")

        rt_i, out_i, _ = _make_runtime(issue_handler)
        self.assertEqual(ih.run_issue_helper_cli(["inspect", "10"], rt_i), 0)
        self.assertIn("Parent: #1 Spec", "\n".join(out_i))
        self.assertIn("Sub-issues:", "\n".join(out_i))
        self.assertIn("Open blockers:", "\n".join(out_i))

        # Relation failures return exit 1 and format unavailable.
        def fail_rel(_c: str, args: list[str]) -> wr.WorkflowCommandResult:
            if args[:2] == ["pr", "view"]:
                return wr.WorkflowCommandResult(1, "", "")
            if args[:2] == ["issue", "view"]:
                return wr.WorkflowCommandResult(0, '{"number":10,"title":"T","state":"OPEN","url":"https://u","comments":[]}', "")
            return wr.WorkflowCommandResult(1, "", "HTTP 500")

        rt_fr, out_fr, err_fr = _make_runtime(fail_rel)
        self.assertEqual(ih.run_issue_helper_cli(["inspect", "10"], rt_fr), 1)
        self.assertIn("(unavailable)", "\n".join(out_fr))
        self.assertIn("HTTP 500", err_fr[0])

        # Meta human + JSON output.
        def meta_handler(_c: str, args: list[str]) -> wr.WorkflowCommandResult:
            if any("labels" in a for a in args):
                return wr.WorkflowCommandResult(0, '[{"name":"bug","color":"f00","description":"desc"}]', "")
            return wr.WorkflowCommandResult(0, '[{"number":1,"title":"v1","due_on":"2026-12-31"}]', "")

        rt_m, out_m, _ = _make_runtime(meta_handler)
        self.assertEqual(ih.run_issue_helper_cli(["meta"], rt_m), 0)
        self.assertEqual(ih.run_issue_helper_cli(["meta", "--json"], rt_m), 0)
        self.assertIn("Labels (1):", out_m[0])
        self.assertIn('"dueOn": "2026-12-31"', out_m[2])

        # Unexpected issue view payload.
        rt_bad, _, err_bad = _make_runtime(
            lambda _c, args: wr.WorkflowCommandResult(0, '{"number":"x"}' if args[:2] == ["issue", "view"] else "", "")
            if args[:2] != ["pr", "view"]
            else wr.WorkflowCommandResult(1, "", "")
        )
        self.assertEqual(ih.run_issue_helper_cli(["inspect", "10"], rt_bad), 1)
        self.assertIn("Unexpected JSON shape", err_bad[0])

    def test_create_edit_comment_close_and_links(self) -> None:
        def handler(_c: str, args: list[str]) -> wr.WorkflowCommandResult:
            if any("milestones" in a for a in args):
                return wr.WorkflowCommandResult(0, '[{"number":3,"title":"v1"}]', "")
            if args[:2] == ["issue", "create"]:
                return wr.WorkflowCommandResult(0, "https://github.com/o/r/issues/55\n", "")
            if "--jq" in args:
                return wr.WorkflowCommandResult(0, "999\n", "")
            if any("comments" in a for a in args):
                return wr.WorkflowCommandResult(0, '{"html_url":"https://c/1"}', "")
            return wr.WorkflowCommandResult(0, "{}", "")

        rt, out, err = _make_runtime(handler, files={"b.md": "hello", "empty.md": "   "})
        self.assertEqual(ih.run_issue_helper_cli(["create", "--title", "Do", "--type", "Task", "--label", "a", "--milestone", "v1", "--body-file", "missing.md"], rt), 1)
        self.assertEqual(ih.run_issue_helper_cli(["create", "--title", "Do", "--type", "Task", "--label", "a", "--milestone", "v1", "--body-file", "b.md", "--dry-run"], rt), 0)
        self.assertEqual(ih.run_issue_helper_cli(["create", "--title", "Do", "--type", "Task", "--label", "a", "--milestone", "3", "--body-file", "b.md"], rt), 0)
        self.assertEqual(ih.run_issue_helper_cli(["edit", "5", "--body-file", "missing.md"], rt), 1)
        self.assertEqual(ih.run_issue_helper_cli(["edit", "5", "--title", "T", "--body-file", "b.md", "--milestone", "none", "--add-label", "a", "--remove-label", "b", "--dry-run"], rt), 0)
        self.assertEqual(ih.run_issue_helper_cli(["edit", "5", "--title", "T", "--body-file", "b.md", "--milestone", "3", "--add-label", "a", "--remove-label", "b"], rt), 0)
        self.assertEqual(ih.run_issue_helper_cli(["comment", "5", "--body-file", "missing.md"], rt), 1)
        self.assertEqual(ih.run_issue_helper_cli(["comment", "5", "--body-file", "empty.md"], rt), 2)
        self.assertEqual(ih.run_issue_helper_cli(["comment", "5", "--body-file", "b.md", "--dry-run"], rt), 0)
        self.assertEqual(ih.run_issue_helper_cli(["comment", "5", "--body", "hi"], rt), 0)
        self.assertEqual(ih.run_issue_helper_cli(["close", "5", "--comment-file", "missing.md"], rt), 1)
        self.assertEqual(ih.run_issue_helper_cli(["close", "5", "--comment", "bye", "--dry-run"], rt), 0)
        self.assertEqual(ih.run_issue_helper_cli(["close", "5", "--comment", "bye"], rt), 0)
        self.assertEqual(ih.run_issue_helper_cli(["link-sub", "1", "2", "--dry-run"], rt), 0)
        self.assertEqual(ih.run_issue_helper_cli(["link-sub", "1", "2"], rt), 0)
        self.assertEqual(ih.run_issue_helper_cli(["link-blocker", "2", "1"], rt), 0)
        self.assertIn("Created #55", "\n".join(out))
        self.assertIn("Closed #5 (reason=completed)", "\n".join(out))
        self.assertIn("Linked #2 as sub-issue of #1", "\n".join(out))
        self.assertIn("Linked #2 as blocked by #1", "\n".join(out))
        self.assertTrue(any("unreadable" in e for e in err))

        # Patch failure on create & missing milestone.
        rt_pf, _, err_pf = _make_runtime(
            lambda _c, args: wr.WorkflowCommandResult(
                0 if args[:2] == ["issue", "create"] else 1,
                "https://github.com/o/r/issues/56" if args[:2] == ["issue", "create"] else "",
                "patch fail",
            ),
            files={"b.md": "hello"},
        )
        self.assertEqual(ih.run_issue_helper_cli(["create", "--title", "Do", "--type", "Task", "--label", "a", "--body-file", "b.md"], rt_pf), 1)
        self.assertIn("do not re-run create", err_pf[0])

        rt_ms, _, err_ms = _make_runtime(
            lambda _c, _a: wr.WorkflowCommandResult(0, "[]", ""), files={"b.md": "hello"}
        )
        self.assertEqual(ih.run_issue_helper_cli(["create", "--title", "Do", "--type", "Task", "--label", "a", "--milestone", "nope", "--body-file", "b.md"], rt_ms), 1)
        self.assertIn("milestone not found", err_ms[0])

    def test_apply_manifest_dry_run_live_and_validation(self) -> None:
        manifest = json.dumps(
            {
                "issues": [
                    {"key": "child", "type": "Task", "title": "Child", "labels": ["t"], "body": "c", "parent": "spec", "blockedBy": [10]},
                    {"key": "spec", "type": "Feature", "title": "Spec", "labels": ["s"], "bodyFile": "b.md", "milestone": "v1"},
                ]
            }
        )
        created_seq = {"n": 100}

        def handler(_c: str, args: list[str]) -> wr.WorkflowCommandResult:
            if any("milestones" in a for a in args):
                return wr.WorkflowCommandResult(0, '[{"number":3,"title":"v1"}]', "")
            if "--method" in args and "POST" in args and args[3] == "repos/{owner}/{repo}/issues":
                created_seq["n"] += 1
                n = created_seq["n"]
                return wr.WorkflowCommandResult(0, json.dumps({"number": n, "id": n * 10, "html_url": f"https://u/{n}"}), "")
            if "--jq" in args:
                return wr.WorkflowCommandResult(0, "555\n", "")
            return wr.WorkflowCommandResult(0, "{}", "")

        rt, out, err = _make_runtime(handler, files={"m.json": manifest, "b.md": "spec body"})
        self.assertEqual(ih.run_issue_helper_cli(["apply", "missing.json"], rt), 1)
        self.assertEqual(ih.run_issue_helper_cli(["apply", "m.json", "--dry-run"], rt), 0)
        self.assertEqual(ih.run_issue_helper_cli(["apply", "m.json"], rt), 0)
        self.assertIn("Created #101 [Feature]", "\n".join(out))
        self.assertIn("Linked #102 as sub-issue of #101", "\n".join(out))
        self.assertIn("Linked #102 as blocked by #10", "\n".join(out))
        self.assertTrue(any("unreadable manifest" in e for e in err))

        bad_manifests = [
            ("not json", "invalid JSON in manifest bm.json"),
            ("[]", "non-empty issues array"),
            ('{"extra":1,"issues":[]}', "unrecognized field"),
            ('{"issues":[]}', "non-empty issues array"),
            ('{"issues":["bad"]}', "invalid manifest entry"),
            ('{"issues":[{"type":"Task","title":"T","labels":["a"],"body":"b","nope":1}]}', "unrecognized field"),
            ('{"issues":[{"type":"Bad","title":"T","labels":["a"],"body":"b"}]}', "valid type"),
            ('{"issues":[{"type":"Task","title":"T","labels":[],"body":"b"}]}', "labels must be"),
            ('{"issues":[{"key":123,"type":"Task","title":"T","labels":["a"],"body":"b"}]}', "key must be"),
            ('{"issues":[{"key":"  ","type":"Task","title":"T","labels":["a"],"body":"b"}]}', "key must be"),
            ('{"issues":[{"type":"Task","title":"T","labels":["a"],"body":456,"bodyFile":"b.md"}]}', "body must be a string"),
            ('{"issues":[{"type":"Task","title":"T","labels":["a"],"bodyFile":456}]}', "bodyFile must be a string"),
            ('{"issues":[{"type":"Task","title":"T","labels":["a"],"body":"b","bodyFile":"b.md"}]}', "exactly one of body or bodyFile"),
            ('{"issues":[{"type":"Task","title":"T","labels":["a"],"bodyFile":"missing.md"}]}', "unreadable body file"),
            ('{"issues":[{"key":"k","type":"Task","title":"T","labels":["a"],"body":"b"},{"key":"k","type":"Task","title":"T2","labels":["a"],"body":"b"}]}', "duplicate key"),
            ('{"issues":[{"type":"Task","title":"T","labels":["a"],"body":"b","parent":"missing"}]}', "unknown parent key"),
            ('{"issues":[{"type":"Task","title":"T","labels":["a"],"body":"b","blockedBy":"nope"}]}', "blockedBy must be"),
            ('{"issues":[{"type":"Task","title":"T","labels":["a"],"body":"b","blockedBy":["missing"]}]}', "unknown blockedBy key"),
            ('{"issues":[{"type":"Task","title":"T","labels":["a"],"body":"b","parent":0}]}', "invalid manifest parent"),
        ]
        # Cover empty/non-list comments, missing created key, and invalid create JSON response.
        self.assertEqual(ih._extract_comments("bad"), [])
        self.assertEqual(ih._extract_comments(["bad", {"body": "ok"}]), [{"author": "unknown", "createdAt": "", "body": "ok"}])
        with self.assertRaisesRegex(RuntimeError, "missing created issue for key"):
            ih._resolve_manifest_target(rt, "missing-key", {})

        rt_bad_create, _, err_bc = _make_runtime(
            lambda _c, _a: wr.WorkflowCommandResult(0, '{"number":"x"}', ""),
            files={"m.json": '{"issues":[{"type":"Task","title":"T","labels":["a"],"body":"b"}]}'},
        )
        self.assertEqual(ih.run_issue_helper_cli(["apply", "m.json"], rt_bad_create), 1)
        self.assertIn("unexpected JSON from issue create", err_bc[0])

        for bm, expected in bad_manifests:
            rt_bm, _, err_bm = _make_runtime(handler, files={"bm.json": bm, "b.md": "ok"})
            self.assertEqual(ih.run_issue_helper_cli(["apply", "bm.json"], rt_bm), 1, bm)
            self.assertIn(expected, "\n".join(err_bm), bm)


if __name__ == "__main__":
    unittest.main()
