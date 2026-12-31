"""Unit tests for pr_comments.py."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from collections.abc import Callable
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pr_comments as pc
import workflow_runtime as wr


def _make_runtime(
    handler: Callable[[str, list[str]], wr.WorkflowCommandResult],
    *,
    files: dict[str, str | None] | None = None,
    stdin: str = "",
) -> tuple[pc.PrCommentsRuntime, list[str], list[str], list[tuple[str, list[str]]]]:
    stdout: list[str] = []
    stderr: list[str] = []
    calls: list[tuple[str, list[str]]] = []
    file_map = files or {}

    def exec_fn(
        cmd: str, args: list[str], _opts: wr.WorkflowCommandOptions | None = None
    ) -> wr.WorkflowCommandResult:
        calls.append((cmd, list(args)))
        return handler(cmd, args)

    base = wr.WorkflowIoRuntime(
        exec_fn=exec_fn,
        write_stdout=stdout.append,
        write_stderr=stderr.append,
        home_dir="/tmp",
    )
    rt = pc.PrCommentsRuntime(
        base=base,
        read_text_file=lambda p: file_map.get(p),
        read_stdin=lambda: stdin,
    )
    return rt, stdout, stderr, calls


class PrCommentsTests(unittest.TestCase):
    def test_parse_args_valid_and_invalid(self) -> None:
        self.assertTrue(pc.parse_args(["--help"])["help"])
        usage = pc.format_usage()
        for expected in (
            "commentId",
            "[outdated]",
            "needs-reply",
            "awaiting-reviewer",
            "inline",
            "top-level review summaries",
        ):
            self.assertIn(expected, usage)
        self.assertEqual(pc.parse_args(["list"]), {"command": "list", "pr_number": None, "help": False})
        self.assertEqual(pc.parse_args(["list", "42"])["pr_number"], 42)
        self.assertEqual(
            pc.parse_args(["reply", "42", "99", "--body", "done", "--dry-run"]),
            {
                "command": "reply",
                "pr_number": 42,
                "comment_id": 99,
                "body": "done",
                "body_file": "",
                "allow_unpushed": False,
                "dry_run": True,
                "help": False,
            },
        )
        self.assertEqual(
            pc.parse_args(["reply", "42", "--batch", "-", "--allow-unpushed"]),
            {
                "command": "reply-batch",
                "pr_number": 42,
                "batch_file": "-",
                "allow_unpushed": True,
                "dry_run": False,
                "help": False,
            },
        )
        for bad in (
            [],
            ["bogus"],
            ["list", "0"],
            ["list", "1", "2"],
            ["reply", "bad"],
            ["reply", "1", "bad"],
            ["reply", "1", "--batch", "-flag"],
            ["reply", "1", "--dry-run"],
            ["reply", "1", "2", "--batch", "a.json", "--body", "x"],
            ["reply", "1", "2", "--body", "x", "--unknown"],
            ["reply", "1", "2", "--body-file", "a.md", "--body", "x"],
            ["reply", "1", "2", "--body", "   "],
            ["reply", "1", "--batch", "a.json", "--body", "x"],
        ):
            with self.assertRaises(RuntimeError):
                pc.parse_args(bad)

    def test_list_threads_pagination_and_summaries(self) -> None:
        thread_page = json.dumps(
            {
                "data": {
                    "repository": {
                        "pullRequest": {
                            "author": {"login": "Alice"},
                            "reviewThreads": {
                                "nodes": [
                                    {
                                        "id": "T1",
                                        "isResolved": False,
                                        "isOutdated": True,
                                        "path": "a.ts",
                                        "line": None,
                                        "originalLine": 12,
                                        "comments": {
                                            "pageInfo": {"hasNextPage": True, "endCursor": "c1"},
                                            "nodes": [
                                                {
                                                    "databaseId": 1,
                                                    "author": {"login": "bob"},
                                                    "body": "line1\nline2",
                                                    "createdAt": "t1",
                                                }
                                            ],
                                        },
                                    },
                                    {
                                        "id": "T2",
                                        "isResolved": False,
                                        "isOutdated": False,
                                        "path": "b.ts",
                                        "line": 5,
                                        "comments": {
                                            "pageInfo": {"hasNextPage": False},
                                            "nodes": [
                                                {
                                                    "databaseId": 2,
                                                    "author": {"login": "alice"},
                                                    "body": "fixed",
                                                    "createdAt": "t2",
                                                }
                                            ],
                                        },
                                    },
                                    {
                                        "id": "T3",
                                        "isResolved": False,
                                        "isOutdated": False,
                                        "path": "c.ts",
                                        "comments": {"nodes": []},
                                    },
                                ]
                            },
                        }
                    }
                }
            }
        )
        extra_page = json.dumps(
            {
                "data": {
                    "node": {
                        "comments": {
                            "pageInfo": {"hasNextPage": False},
                            "nodes": [
                                {
                                    "databaseId": 3,
                                    "author": None,
                                    "body": "follow-up",
                                    "createdAt": "t3",
                                }
                            ],
                        }
                    }
                }
            }
        )
        reviews_json = json.dumps(
            {
                "reviews": [
                    "not-a-dict",
                    {"state": "COMMENTED", "author": {"login": "bot"}, "body": "summary", "submittedAt": "s1"},
                    {"state": "APPROVED", "author": {"login": "bot"}, "body": "   "},
                ]
            }
        )

        def handler(cmd: str, args: list[str]) -> wr.WorkflowCommandResult:
            if cmd == "git" and args == ["branch", "--show-current"]:
                return wr.WorkflowCommandResult(0, "feat/x\n", "")
            if cmd == "gh" and args[:2] == ["pr", "list"]:
                return wr.WorkflowCommandResult(0, "77\n", "")
            if cmd == "gh" and "--paginate" in args:
                return wr.WorkflowCommandResult(0, thread_page, "")
            if cmd == "gh" and "threadId=T1" in args:
                return wr.WorkflowCommandResult(0, extra_page, "")
            if cmd == "gh" and args[:2] == ["pr", "view"]:
                return wr.WorkflowCommandResult(0, reviews_json, "")
            raise AssertionError(f"Unexpected call: {cmd} {args}")

        rt, stdout, stderr, _ = _make_runtime(handler)
        self.assertEqual(pc.run_pr_comments_cli(["list"], rt), 0)
        joined = "\n".join(stdout)
        self.assertIn("PR #77 Unresolved Threads (3 total: 2 needs-reply, 1 awaiting-reviewer)", joined)
        self.assertIn("[outdated] a.ts:12", joined)
        self.assertIn("c.ts:file", joined)
        self.assertIn("follow-up", joined)
        self.assertIn("Top-Level Review Summaries", joined)
        self.assertEqual(stderr, [])

        # Also cover no open PR, empty threads, malformed pagination payload, and non-list reviews.
        rt_none, _out_none, err_none, _ = _make_runtime(
            lambda cmd, _a: wr.WorkflowCommandResult(0, "feat/none\n" if cmd == "git" else "", "")
        )
        self.assertEqual(pc.run_pr_comments_cli(["list"], rt_none), 1)
        self.assertIn("no open pull request", err_none[0])

        rt_empty, out_empty, _, _ = _make_runtime(
            lambda _c, args: wr.WorkflowCommandResult(0, "{}" if "reviews" in args else "", "")
        )
        self.assertEqual(pc.run_pr_comments_cli(["list", "5"], rt_empty), 0)
        self.assertIn("(none)", "\n".join(out_empty))

        # Cover pagination returning missing comments dict.
        bad_extra = json.dumps({"data": {"node": {}}})
        rt_bad_pg, _, _, _ = _make_runtime(
            lambda _c, args: wr.WorkflowCommandResult(
                0,
                thread_page if "--paginate" in args else (bad_extra if "threadId=T1" in args else '{"reviews":[]}'),
                "",
            )
        )
        self.assertEqual(pc.run_pr_comments_cli(["list", "5"], rt_bad_pg), 0)

    def test_reply_guards_dry_run_and_batch(self) -> None:
        # Mismatched HEAD on current branch refuses reply.
        def head_mismatch(cmd: str, args: list[str]) -> wr.WorkflowCommandResult:
            if cmd == "gh" and args[:2] == ["pr", "view"]:
                return wr.WorkflowCommandResult(0, '{"headRefName":"feat","headRefOid":"aaaa1111"}', "")
            if cmd == "git" and args == ["branch", "--show-current"]:
                return wr.WorkflowCommandResult(0, "feat\n", "")
            if cmd == "git" and args == ["rev-parse", "HEAD"]:
                return wr.WorkflowCommandResult(0, "bbbb2222\n", "")
            return wr.WorkflowCommandResult(0, "", "")

        rt, _, stderr, _ = _make_runtime(head_mismatch)
        self.assertEqual(
            pc.run_pr_comments_cli(["reply", "10", "5", "--body", "hi"], rt), 1
        )
        self.assertIn("does not match PR #10 remote head", stderr[0])

        # Matching current branch + live POST reply + body-file errors.
        def head_match(cmd: str, args: list[str]) -> wr.WorkflowCommandResult:
            if cmd == "gh" and args[:2] == ["pr", "view"]:
                return wr.WorkflowCommandResult(0, '{"headRefName":"feat","headRefOid":"aaaa1111"}', "")
            if cmd == "git" and args == ["branch", "--show-current"]:
                return wr.WorkflowCommandResult(0, "feat\n", "")
            if cmd == "git" and args == ["rev-parse", "HEAD"]:
                return wr.WorkflowCommandResult(0, "aaaa1111\n", "")
            return wr.WorkflowCommandResult(0, "{}", "")

        rt_ok, out_ok, err_ok, _ = _make_runtime(
            head_match, files={"ok.md": "reply text", "empty.md": "   "}
        )
        self.assertEqual(
            pc.run_pr_comments_cli(["reply", "10", "5", "--body-file", "missing.md"], rt_ok), 1
        )
        self.assertEqual(
            pc.run_pr_comments_cli(["reply", "10", "5", "--body-file", "empty.md"], rt_ok), 2
        )
        self.assertEqual(
            pc.run_pr_comments_cli(["reply", "10", "5", "--body-file", "ok.md"], rt_ok), 0
        )
        self.assertEqual(
            pc.run_pr_comments_cli(["reply", "10", "5", "--body", "hi", "--dry-run"], rt_ok), 0
        )
        self.assertEqual(
            pc.run_pr_comments_cli(
                ["reply", "10", "5", "--body", "hi", "--allow-unpushed", "--dry-run"], rt_ok
            ),
            0,
        )
        self.assertIn("Replied to comment 5", "\n".join(out_ok))
        self.assertIn("bypassed (--allow-unpushed)", "\n".join(out_ok))
        self.assertIn("unreadable body file", err_ok[0])

        # Other branch present locally (matching and mismatching) and absent locally.
        def other_branch_match(cmd: str, args: list[str]) -> wr.WorkflowCommandResult:
            if cmd == "gh" and args[:2] == ["pr", "view"]:
                return wr.WorkflowCommandResult(0, '{"headRefName":"feat","headRefOid":"aaaa1111"}', "")
            if cmd == "git" and args == ["branch", "--show-current"]:
                return wr.WorkflowCommandResult(0, "main\n", "")
            if cmd == "git" and args[0] == "show-ref":
                return wr.WorkflowCommandResult(0, "", "")
            if cmd == "git" and args == ["rev-parse", "refs/heads/feat"]:
                return wr.WorkflowCommandResult(0, "aaaa1111\n", "")
            return wr.WorkflowCommandResult(0, "", "")

        rt_other, out_other, _, _ = _make_runtime(other_branch_match)
        self.assertEqual(
            pc.run_pr_comments_cli(["reply", "10", "5", "--body", "hi", "--dry-run"], rt_other), 0
        )
        self.assertIn("local branch feat aaaa111", "\n".join(out_other))

        def other_branch_mismatch(cmd: str, args: list[str]) -> wr.WorkflowCommandResult:
            if cmd == "gh" and args[:2] == ["pr", "view"]:
                return wr.WorkflowCommandResult(0, '{"headRefName":"feat","headRefOid":"aaaa1111"}', "")
            if cmd == "git" and args == ["branch", "--show-current"]:
                return wr.WorkflowCommandResult(0, "main\n", "")
            if cmd == "git" and args[0] == "show-ref":
                return wr.WorkflowCommandResult(0, "", "")
            return wr.WorkflowCommandResult(0, "cccc3333\n", "")

        rt_om, _, err_om, _ = _make_runtime(other_branch_mismatch)
        self.assertEqual(
            pc.run_pr_comments_cli(["reply", "10", "5", "--body", "hi"], rt_om), 1
        )
        self.assertIn("local branch feat", err_om[0])

        def branch_absent(cmd: str, args: list[str]) -> wr.WorkflowCommandResult:
            if cmd == "gh" and args[:2] == ["pr", "view"]:
                return wr.WorkflowCommandResult(0, '{"headRefName":"feat","headRefOid":"aaaa1111"}', "")
            if cmd == "git" and args == ["branch", "--show-current"]:
                return wr.WorkflowCommandResult(0, "main\n", "")
            return wr.WorkflowCommandResult(1, "", "")

        rt_abs, out_abs, _, _ = _make_runtime(branch_absent)
        self.assertEqual(
            pc.run_pr_comments_cli(["reply", "10", "5", "--body", "hi", "--dry-run"], rt_abs), 0
        )
        self.assertIn("not present locally", "\n".join(out_abs))

        # Unexpected pr view payload.
        rt_bad_pr, _, err_bad_pr, _ = _make_runtime(
            lambda _c, _a: wr.WorkflowCommandResult(0, '{"headRefName":123}', "")
        )
        self.assertEqual(
            pc.run_pr_comments_cli(["reply", "10", "5", "--body", "hi"], rt_bad_pr), 1
        )
        self.assertIn("Unexpected JSON shape", err_bad_pr[0])

        # Batch reply: valid stdin, missing file, bad json shape, bad entry.
        batch_ok = json.dumps([{"commentId": 1, "body": "a"}, {"commentId": 2, "body": "b"}])
        rt_batch, out_batch, err_batch, _ = _make_runtime(
            head_match,
            files={"batch.json": batch_ok},
            stdin=batch_ok,
        )
        self.assertEqual(
            pc.run_pr_comments_cli(["reply", "10", "--batch", "missing.json"], rt_batch), 1
        )
        self.assertEqual(
            pc.run_pr_comments_cli(["reply", "10", "--batch", "-", "--allow-unpushed"], rt_batch), 0
        )
        self.assertEqual(
            pc.run_pr_comments_cli(["reply", "10", "--batch", "batch.json", "--dry-run"], rt_batch), 0
        )
        self.assertIn("unreadable batch file", err_batch[0])
        self.assertIn("[dry-run] body: b", "\n".join(out_batch))

        for bad_batch, expected in (
            ("[]", "invalid batch"),
            ('[{"commentId":0,"body":"x"}]', "invalid batch"),
            ('[{"commentId":true,"body":"x"}]', "invalid batch"),
            ("not json", "invalid JSON in batch file -"),
        ):
            rt_bb, _, err_bb, _ = _make_runtime(head_match, stdin=bad_batch)
            self.assertEqual(
                pc.run_pr_comments_cli(["reply", "10", "--batch", "-"], rt_bb), 1
            )
            self.assertIn(expected, err_bb[0])

        rt_bf_bad, _, err_bf_bad, _ = _make_runtime(
            head_match, files={"empty.json": "[]", "bad.json": "{oops"}
        )
        self.assertEqual(
            pc.run_pr_comments_cli(["reply", "10", "--batch", "empty.json"], rt_bf_bad), 1
        )
        self.assertEqual(
            pc.run_pr_comments_cli(["reply", "10", "--batch", "bad.json"], rt_bf_bad), 1
        )
        self.assertIn("invalid batch: expected non-empty JSON array", err_bf_bad[0])
        self.assertIn("invalid JSON in batch file bad.json", err_bf_bad[1])

    def test_default_runtime_reads_file_and_stdin(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "in.txt"
            p.write_text("from-fd", encoding="utf-8")
            with p.open("r", encoding="utf-8") as fh:
                rt = pc.create_default_runtime(stdin_fd=fh.fileno())
                self.assertEqual(rt.read_stdin(), "from-fd")
            self.assertEqual(rt.read_text_file(str(p)), "from-fd")


if __name__ == "__main__":
    unittest.main()
