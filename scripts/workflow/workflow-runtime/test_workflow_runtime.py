"""Unit tests for workflow_runtime.py."""

from __future__ import annotations

import contextlib
import io
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import workflow_runtime as wr


class WorkflowRuntimeTests(unittest.TestCase):
    def test_json_and_graphql_parsers(self) -> None:
        self.assertTrue(wr.is_record({"a": 1}))
        self.assertFalse(wr.is_record([]))
        self.assertFalse(wr.is_record(None))

        raw_jsonl = '{"a":1}\n\n[2,3]\n{"check_runs":[{"name":"ci"},"bad"]}\n'
        self.assertEqual(len(wr.parse_jsonl_chunks(raw_jsonl)), 3)
        self.assertEqual(len(wr.parse_jsonl_pages(raw_jsonl)), 2)
        self.assertEqual(wr.parse_check_run_records(raw_jsonl), [{"name": "ci"}])

        graphql = "\n".join(
            [
                '{"data":{"repository":{"pullRequest":{"author":{"login":"Octo"},"reviewThreads":{"nodes":[{"isResolved":false},{"isResolved":true},"bad"]}}}}}',
                '{"data":{"repository":{"pullRequest":{"author":null,"reviewThreads":null}}}}',
                '{"data":{"repository":{"noPr":true}}}',
                '{"data":"skip"}',
            ]
        )
        pages = wr.parse_review_thread_pages(graphql)
        self.assertEqual(pages[0]["prAuthor"], "octo")
        self.assertEqual(wr.count_unresolved_threads(graphql), 1)

    def test_timeout_handling_and_exec_or_throw(self) -> None:
        runtime = wr.create_base_workflow_runtime()
        immediate = runtime.exec(
            sys.executable, ["-c", "print('hi')"], wr.WorkflowCommandOptions(timeout_ms=0)
        )
        self.assertTrue(immediate.timed_out)
        self.assertEqual(immediate.exit_code, 124)

        ok = runtime.exec(
            sys.executable,
            ["-c", "import os; print(os.environ.get('TO_REMOVE', 'gone'))"],
            wr.WorkflowCommandOptions(env={"TO_REMOVE": None}),
        )
        self.assertEqual(ok.exit_code, 0)
        self.assertEqual(ok.stdout.strip(), "gone")

        timed = runtime.exec(
            sys.executable,
            ["-c", "import time; time.sleep(5)"],
            wr.WorkflowCommandOptions(timeout_ms=80),
        )
        self.assertTrue(timed.timed_out)
        self.assertEqual(timed.exit_code, 124)
        self.assertIn("timed out", timed.stderr)

        with self.assertRaises(wr.WorkflowCommandTimeoutError):
            wr.exec_or_throw(
                runtime,
                sys.executable,
                ["-c", "import time; time.sleep(5)"],
                "Slow step",
                wr.WorkflowCommandOptions(timeout_ms=80),
            )

        with self.assertRaisesRegex(RuntimeError, "Bad step failed: oops"):
            wr.exec_or_throw(
                runtime,
                sys.executable,
                ["-c", "import sys; sys.stderr.write('oops'); raise SystemExit(2)"],
                "Bad step",
            )

    def test_stdio_tty_seam_and_home_dir(self) -> None:
        buf_out = io.StringIO()
        buf_err = io.StringIO()
        with contextlib.redirect_stdout(buf_out), contextlib.redirect_stderr(buf_err):
            expected_tty = sys.stderr.isatty()
            rt_default = wr.create_base_workflow_runtime()
            rt_default.write_stdout("hello")
            rt_default.write_stderr("warn")
        self.assertEqual(buf_out.getvalue(), "hello\n")
        self.assertEqual(buf_err.getvalue(), "warn\n")
        self.assertEqual(rt_default.home_dir, os.environ.get("HOME", ""))
        self.assertEqual(rt_default.is_stderr_tty, expected_tty)

        rt_tty = wr.create_base_workflow_runtime({"HOME": "/tmp/h"}, is_stderr_tty=True)
        self.assertEqual(rt_tty.home_dir, "/tmp/h")
        self.assertTrue(rt_tty.is_stderr_tty)
        rt_non_tty = wr.create_base_workflow_runtime({}, is_stderr_tty=False)
        self.assertFalse(rt_non_tty.is_stderr_tty)

    def test_helpers_and_cli_runner(self) -> None:
        self.assertEqual(wr.format_error_message(RuntimeError("boom")), "boom")
        self.assertEqual(wr.format_error_message("raw"), "raw")
        self.assertTrue(wr.is_positive_int_string("1"))
        self.assertFalse(wr.is_positive_int_string("0"))
        self.assertFalse(wr.is_positive_int_string("abc"))
        self.assertEqual(wr.parse_json_record('{"ok":true}'), {"ok": True})
        self.assertIsNone(wr.parse_json_record("[1,2]"))

        with self.assertRaisesRegex(RuntimeError, "usage"):
            wr.parse_subcommand_head([], lambda: "usage")
        self.assertTrue(wr.parse_subcommand_head(["--help"], lambda: "usage")[2])
        self.assertEqual(
            wr.parse_subcommand_head(["list", "12"], lambda: "usage"),
            ("list", ["12"], False),
        )

        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "note.txt"
            p.write_text("hello", encoding="utf-8")
            self.assertEqual(wr.read_optional_text_file(str(p)), "hello")
            self.assertIsNone(wr.read_optional_text_file(str(Path(tmp) / "missing")))

        self.assertEqual(
            wr.extract_open_blocker_summaries(
                [
                    {"number": 1, "title": "A", "state": "OPEN"},
                    {"number": 2, "title": "B", "state": "CLOSED"},
                    {"number": "x", "title": "C", "state": "OPEN"},
                ]
            ),
            [{"number": 1, "title": "A"}],
        )

        with self.assertRaisesRegex(RuntimeError, "both --body and --body-file"):
            wr.assert_body_or_body_file(True, True, "hi", lambda: "usage")
        with self.assertRaisesRegex(RuntimeError, "usage"):
            wr.assert_body_or_body_file(False, False, "", lambda: "usage")
        with self.assertRaisesRegex(RuntimeError, "non-empty"):
            wr.assert_body_or_body_file(True, False, "   ", lambda: "usage")
        wr.assert_body_or_body_file(True, False, "ok", lambda: "usage")

        class BadRuntime:
            def exec(self, *_args: object, **_kw: object) -> wr.WorkflowCommandResult:
                return wr.WorkflowCommandResult(exit_code=0, stdout="[]", stderr="")

        with self.assertRaisesRegex(RuntimeError, "Unexpected JSON shape"):
            wr.exec_gh_view_json(BadRuntime(), "pr", 183, "number")

        class OkRuntime:
            def exec(self, *_args: object, **_kw: object) -> wr.WorkflowCommandResult:
                return wr.WorkflowCommandResult(
                    exit_code=0, stdout='{"number":183}', stderr=""
                )

        self.assertEqual(
            wr.exec_gh_view_json(OkRuntime(), "pr", 183, "number"), {"number": 183}
        )

        stdout: list[str] = []
        stderr: list[str] = []
        self.assertEqual(
            wr.run_workflow_cli(
                ["--help"],
                stdout.append,
                stderr.append,
                lambda _a: {"help": True},
                lambda: "usage text",
                lambda _o: 0,
            ),
            0,
        )
        self.assertEqual(stdout, ["usage text"])

        self.assertEqual(
            wr.run_workflow_cli(
                ["bad"],
                stdout.append,
                stderr.append,
                lambda _a: (_ for _ in ()).throw(ValueError("bad arg")),
                lambda: "usage text",
                lambda _o: 0,
            ),
            2,
        )
        self.assertEqual(
            wr.run_workflow_cli(
                ["ok"],
                stdout.append,
                stderr.append,
                lambda _a: {"help": False},
                lambda: "usage text",
                lambda _o: (_ for _ in ()).throw(RuntimeError("boom")),
                catch_execution_errors=True,
            ),
            1,
        )
        self.assertEqual(stderr, ["bad arg", "boom"])
        self.assertEqual(
            wr.run_workflow_cli(
                ["ok"],
                stdout.append,
                stderr.append,
                lambda _a: {"help": False},
                lambda: "usage text",
                lambda _o: 7,
            ),
            7,
        )

        self.assertIsNone(
            wr.run_workflow_cli_main(False, lambda _a, _r: 0, lambda: None)
        )
        exits: list[int] = []
        self.assertEqual(
            wr.run_workflow_cli_main(
                True,
                lambda a, r: 0 if a == ["x"] and r == "rt" else 1,
                lambda: "rt",
                argv=["x"],
                exit_fn=exits.append,
            ),
            0,
        )
        self.assertEqual(exits, [0])


if __name__ == "__main__":
    unittest.main()
