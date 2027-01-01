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

        graphql = (
            '{"data":{"repository":{"pullRequest":{"author":{"login":"Octo"},"reviewThreads":{"nodes":[{"isResolved":false},{"isResolved":true},"bad"]}}}}}\n'
            '{"data":{"repository":{"pullRequest":{"author":null,"reviewThreads":null}}}}\n'
            '{"data":{"repository":{"noPr":true}}}\n'
            '{"data":"skip"}'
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

        with self.assertRaises(RuntimeError) as both_ctx:
            wr.exec_or_throw(
                runtime,
                sys.executable,
                [
                    "-c",
                    "import sys; sys.stdout.write('out-detail'); sys.stderr.write('err-detail'); raise SystemExit(1)",
                ],
                "Push branch",
            )
        self.assertIn("err-detail", str(both_ctx.exception))
        self.assertIn("out-detail", str(both_ctx.exception))

        with self.assertRaisesRegex(RuntimeError, "Stdout only failed: only-out"):
            wr.exec_or_throw(
                runtime,
                sys.executable,
                ["-c", "import sys; sys.stdout.write('only-out'); raise SystemExit(1)"],
                "Stdout only",
            )

        class TimedOutWithBoth:
            def exec(self, *_args: object, **_kw: object) -> wr.WorkflowCommandResult:
                return wr.WorkflowCommandResult(
                    exit_code=124,
                    stdout="partial-out",
                    stderr="partial-err",
                    timed_out=True,
                )

        with self.assertRaises(wr.WorkflowCommandTimeoutError) as timeout_ctx:
            wr.exec_or_throw(TimedOutWithBoth(), "git", ["push"], "Push timeout")
        self.assertIn("partial-err", str(timeout_ctx.exception))
        self.assertIn("partial-out", str(timeout_ctx.exception))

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

    def test_load_workflow_config(self) -> None:
        repo_cfg = wr.load_workflow_config(env={})
        self.assertTrue(repo_cfg.project.enabled)
        self.assertIsNone(repo_cfg.project.title)
        self.assertEqual(repo_cfg.project.status_field, "Status")
        self.assertEqual(
            repo_cfg.ticket_start.post_create_cmd,
            ("bun", "install", "--frozen-lockfile", "--prefer-offline"),
        )
        self.assertEqual(repo_cfg.ticket_start.post_create_check_path, "node_modules")
        self.assertFalse(hasattr(repo_cfg.pull_request, "verify_commands"))
        self.assertIn("justfile", repo_cfg.pull_request.non_runtime_exact)
        self.assertNotIn("package.json", repo_cfg.pull_request.non_runtime_exact)
        self.assertNotIn("bun.lock", repo_cfg.pull_request.non_runtime_exact)

        repo_root = Path(__file__).resolve().parents[3]
        import json as _json

        rp_excludes = _json.loads(
            (repo_root / "release-please-config.json").read_text(encoding="utf-8")
        )["packages"]["."]["exclude-paths"]
        expected_prefixes = tuple(
            f"{p}/" for p in rp_excludes if (repo_root / p).is_dir()
        )
        expected_exact = frozenset(
            p for p in rp_excludes if not (repo_root / p).is_dir()
        )
        self.assertEqual(
            frozenset(repo_cfg.pull_request.non_runtime_prefixes),
            frozenset(expected_prefixes),
        )
        self.assertEqual(repo_cfg.pull_request.non_runtime_exact, expected_exact)

        with tempfile.TemporaryDirectory() as tmp:
            # Missing config returns generic defaults (project auto-discovery enabled).
            default_cfg = wr.load_workflow_config(tmp, env={})
            self.assertEqual(default_cfg.project, wr.WorkflowProjectConfig())
            self.assertEqual(default_cfg.ticket_start.post_create_cmd, ())
            self.assertIsNone(default_cfg.ticket_start.post_create_check_path)
            self.assertFalse(hasattr(default_cfg.pull_request, "verify_commands"))

            # Missing explicit WORKFLOW_CONFIG raises RuntimeError.
            with self.assertRaisesRegex(RuntimeError, "WORKFLOW_CONFIG file not found"):
                wr.load_workflow_config(
                    tmp, env={"WORKFLOW_CONFIG": str(Path(tmp) / "missing.json")}
                )

            # Custom config via WORKFLOW_CONFIG without project + WORKFLOW_POST_CREATE_CMD override.
            custom_path = Path(tmp) / "custom.json"
            custom_path.write_text(
                '{"ticketStart":{"postCreateCmd":["npm","ci"],"postCreateCheckPath":"node_modules"},'
                '"pullRequest":{"nonRuntimePrefixes":["docs/"],"nonRuntimeExact":["README.md"]}}',
                encoding="utf-8",
            )
            custom_cfg = wr.load_workflow_config(
                tmp, env={"WORKFLOW_CONFIG": str(custom_path)}
            )
            self.assertTrue(custom_cfg.project.enabled)
            self.assertIsNone(custom_cfg.project.title)
            self.assertEqual(custom_cfg.ticket_start.post_create_cmd, ("npm", "ci"))
            self.assertEqual(custom_cfg.pull_request.non_runtime_prefixes, ("docs/",))
            self.assertEqual(custom_cfg.pull_request.non_runtime_exact, frozenset({"README.md"}))

            overridden = wr.load_workflow_config(
                tmp,
                env={
                    "WORKFLOW_CONFIG": str(custom_path),
                    "WORKFLOW_POST_CREATE_CMD": "pnpm install --frozen-lockfile",
                },
            )
            self.assertEqual(
                overridden.ticket_start.post_create_cmd,
                ("pnpm", "install", "--frozen-lockfile"),
            )

            disabled = wr.load_workflow_config(
                tmp,
                env={
                    "WORKFLOW_CONFIG": str(custom_path),
                    "WORKFLOW_POST_CREATE_CMD": "",
                },
            )
            self.assertEqual(disabled.ticket_start.post_create_cmd, ())

            proj_set = wr.load_workflow_config(
                tmp,
                env={
                    "WORKFLOW_CONFIG": str(custom_path),
                    "WORKFLOW_PROJECT_TITLE": "DevTools",
                },
            )
            self.assertEqual(
                proj_set.project,
                wr.WorkflowProjectConfig(enabled=True, title="DevTools", status_field="Status"),
            )

            proj_disabled = wr.load_workflow_config(
                env={"WORKFLOW_PROJECT_TITLE": ""},
            )
            self.assertFalse(proj_disabled.project.enabled)

            false_cfg_path = Path(tmp) / "false.json"
            false_cfg_path.write_text('{"project": false}', encoding="utf-8")
            self.assertFalse(
                wr.load_workflow_config(tmp, env={"WORKFLOW_CONFIG": str(false_cfg_path)}).project.enabled
            )

            true_cfg_path = Path(tmp) / "true.json"
            true_cfg_path.write_text('{"project": true}', encoding="utf-8")
            self.assertTrue(
                wr.load_workflow_config(tmp, env={"WORKFLOW_CONFIG": str(true_cfg_path)}).project.enabled
            )

            bad_proj_path = Path(tmp) / "badproj.json"
            bad_proj_path.write_text('{"project": 8}', encoding="utf-8")
            with self.assertRaisesRegex(RuntimeError, "project must be an object"):
                wr.load_workflow_config(tmp, env={"WORKFLOW_CONFIG": str(bad_proj_path)})

            # Invalid JSON and non-object root raise RuntimeError.
            bad_json = Path(tmp) / "bad.json"
            bad_json.write_text("{not-json", encoding="utf-8")
            with self.assertRaisesRegex(RuntimeError, "Failed to load workflow config"):
                wr.load_workflow_config(tmp, env={"WORKFLOW_CONFIG": str(bad_json)})

            list_json = Path(tmp) / "list.json"
            list_json.write_text("[]", encoding="utf-8")
            with self.assertRaisesRegex(RuntimeError, "root must be an object"):
                wr.load_workflow_config(tmp, env={"WORKFLOW_CONFIG": str(list_json)})

    def test_transient_http_retry_and_backoff(self) -> None:
        self.assertTrue(wr.is_transient_http_error("gh: HTTP 502 (https://api.github.com/graphql)"))
        self.assertTrue(wr.is_transient_http_error("gh: HTTP/1.1 503"))
        self.assertTrue(wr.is_transient_http_error("502 Bad Gateway"))
        self.assertTrue(wr.is_transient_http_error("503 Service Unavailable"))
        self.assertTrue(wr.is_transient_http_error("504 Gateway Timeout"))
        self.assertFalse(wr.is_transient_http_error("PR #502 not found"))
        self.assertFalse(wr.is_transient_http_error("HTTP 404 Not Found"))
        self.assertFalse(wr.is_transient_http_error("HTTP 500 Internal Server Error"))
        self.assertFalse(wr.is_transient_http_error("Title: Fix Bad Gateway handling"))
        self.assertFalse(wr.is_transient_http_error("error: Service Unavailable in user comment"))
        self.assertFalse(wr.is_transient_http_error("PR body mentions Gateway Timeout"))

        attempts = {"count": 0}
        sleeps: list[float] = []
        now = {"ms": 0.0}

        def flaky_exec(
            _c: str, _a: list[str], _o: wr.WorkflowCommandOptions | None = None
        ) -> wr.WorkflowCommandResult:
            attempts["count"] += 1
            if attempts["count"] < 3:
                return wr.WorkflowCommandResult(1, "", f"gh: HTTP 50{attempts['count'] + 1} Bad Gateway")
            return wr.WorkflowCommandResult(0, "ok", "")

        def fake_sleep(ms: float) -> None:
            sleeps.append(ms)
            now["ms"] += ms

        rt = wr.WorkflowIoRuntime(flaky_exec, lambda _m: None, lambda _m: None, "/tmp")
        out = wr.exec_or_throw_with_retry(
            rt,
            "gh",
            ["api", "graphql"],
            "Query",
            sleep_fn=fake_sleep,
            now_fn=lambda: now["ms"],
            deadline_ms=10_000.0,
        )
        self.assertEqual(out, "ok")
        self.assertEqual(attempts["count"], 3)
        self.assertEqual(sleeps, [1000.0, 2000.0])

        # Non-transient error fails immediately without sleeping.
        sleeps_nt: list[float] = []
        rt_nt = wr.WorkflowIoRuntime(
            lambda _c, _a, _o=None: wr.WorkflowCommandResult(1, "", "HTTP 404 Not Found"),
            lambda _m: None,
            lambda _m: None,
            "/tmp",
        )
        with self.assertRaisesRegex(RuntimeError, "HTTP 404"):
            wr.exec_or_throw_with_retry(rt_nt, "gh", ["api"], "Query", sleep_fn=sleeps_nt.append)
        self.assertEqual(sleeps_nt, [])

        # Exhausting retries raises last error.
        sleeps_ex: list[float] = []
        rt_ex = wr.WorkflowIoRuntime(
            lambda _c, _a, _o=None: wr.WorkflowCommandResult(1, "", "HTTP 504 Gateway Timeout"),
            lambda _m: None,
            lambda _m: None,
            "/tmp",
        )
        with self.assertRaisesRegex(RuntimeError, "HTTP 504"):
            wr.exec_or_throw_with_retry(
                rt_ex,
                "gh",
                ["api"],
                "Query",
                sleep_fn=sleeps_ex.append,
                retry_delays_ms=(100.0, 200.0),
            )
        self.assertEqual(sleeps_ex, [100.0, 200.0])

        # Deadline shorter than next retry delay raises timeout immediately without sleeping.
        sleeps_dl: list[float] = []
        with self.assertRaises(wr.WorkflowCommandTimeoutError):
            wr.exec_or_throw_with_retry(
                rt_ex,
                "gh",
                ["api"],
                "Query",
                sleep_fn=sleeps_dl.append,
                now_fn=lambda: 0.0,
                deadline_ms=500.0,
                retry_delays_ms=(1000.0,),
            )
        self.assertEqual(sleeps_dl, [])

        # Timeout error is not retried.
        rt_to = wr.WorkflowIoRuntime(
            lambda _c, _a, _o=None: wr.WorkflowCommandResult(124, "", "deadline", timed_out=True),
            lambda _m: None,
            lambda _m: None,
            "/tmp",
        )
        with self.assertRaises(wr.WorkflowCommandTimeoutError):
            wr.exec_or_throw_with_retry(rt_to, "gh", ["api"], "Query", sleep_fn=sleeps_dl.append)
        self.assertEqual(sleeps_dl, [])

        # Abort fired during retry sleep stops immediately without issuing extra calls.
        abort_calls = {"n": 0}
        aborted = {"flag": False}

        def fail_502(_c: str, _a: list[str], _o: wr.WorkflowCommandOptions | None = None) -> wr.WorkflowCommandResult:
            abort_calls["n"] += 1
            return wr.WorkflowCommandResult(1, "", "gh: HTTP 502 Bad Gateway")

        def sleep_aborts(_ms: float) -> None:
            aborted["flag"] = True

        rt_ab = wr.WorkflowIoRuntime(fail_502, lambda _m: None, lambda _m: None, "/tmp")
        with self.assertRaisesRegex(wr.WorkflowCommandTimeoutError, "aborted"):
            wr.exec_or_throw_with_retry(
                rt_ab,
                "gh",
                ["api"],
                "Query",
                sleep_fn=sleep_aborts,
                retry_delays_ms=(1000.0, 2000.0),
                abort_check=lambda: aborted["flag"],
            )
        self.assertEqual(abort_calls["n"], 1)

        # Abort fired during the failing call itself stops before sleeping.
        abort_before_sleep = {"flag": False}
        sleeps_ab: list[float] = []

        def fail_and_abort(
            _c: str, _a: list[str], _o: wr.WorkflowCommandOptions | None = None
        ) -> wr.WorkflowCommandResult:
            abort_before_sleep["flag"] = True
            return wr.WorkflowCommandResult(1, "", "gh: HTTP 503 Service Unavailable")

        rt_ab2 = wr.WorkflowIoRuntime(fail_and_abort, lambda _m: None, lambda _m: None, "/tmp")
        with self.assertRaisesRegex(wr.WorkflowCommandTimeoutError, "aborted while retrying"):
            wr.exec_or_throw_with_retry(
                rt_ab2,
                "gh",
                ["api"],
                "Query",
                sleep_fn=sleeps_ab.append,
                retry_delays_ms=(1000.0,),
                abort_check=lambda: abort_before_sleep["flag"],
            )
        self.assertEqual(sleeps_ab, [])

    def test_cancel_event_aborts_sleeping_subprocess_and_threads_into_retry(self) -> None:
        import threading
        import time

        runtime = wr.create_base_workflow_runtime()

        # Pre-set cancel_event returns immediately without running the command.
        pre_cancelled = threading.Event()
        pre_cancelled.set()
        pre_res = runtime.exec(
            sys.executable,
            ["-c", "print('should-not-run')"],
            wr.WorkflowCommandOptions(cancel_event=pre_cancelled),
        )
        self.assertTrue(pre_res.timed_out)
        self.assertEqual(pre_res.exit_code, 124)
        self.assertEqual(pre_res.stdout, "")

        # Setting cancel_event while a subprocess sleeps terminates it promptly.
        cancel_ev = threading.Event()
        timer = threading.Timer(0.15, cancel_ev.set)
        started = time.monotonic()
        timer.start()
        try:
            res = runtime.exec(
                sys.executable,
                ["-c", "import time; time.sleep(10)"],
                wr.WorkflowCommandOptions(timeout_ms=10_000, cancel_event=cancel_ev),
            )
        finally:
            timer.cancel()
        elapsed = time.monotonic() - started
        self.assertTrue(res.timed_out)
        self.assertEqual(res.exit_code, 124)
        self.assertIn("aborted", res.stderr.lower())
        self.assertLess(elapsed, 2.0)

        # Timeout with cancel_event set (never triggered) still enforces timeout_ms.
        never_cancel = threading.Event()
        timeout_res = runtime.exec(
            sys.executable,
            ["-c", "import time; time.sleep(10)"],
            wr.WorkflowCommandOptions(timeout_ms=100, cancel_event=never_cancel),
        )
        self.assertTrue(timeout_res.timed_out)
        self.assertEqual(timeout_res.exit_code, 124)
        self.assertIn("timed out", timeout_res.stderr.lower())

        # exec_or_throw_with_retry threads cancel_event into WorkflowCommandOptions.
        seen_events: list[threading.Event | None] = []
        ev = threading.Event()

        def spy_exec(
            _c: str, _a: list[str], opts: wr.WorkflowCommandOptions | None = None
        ) -> wr.WorkflowCommandResult:
            seen_events.append(opts.cancel_event if opts is not None else None)
            return wr.WorkflowCommandResult(0, "ok", "")

        spy_rt = wr.WorkflowIoRuntime(spy_exec, lambda _m: None, lambda _m: None, "/tmp")
        self.assertEqual(
            wr.exec_or_throw_with_retry(spy_rt, "gh", ["api"], "Query", cancel_event=ev),
            "ok",
        )
        self.assertEqual(seen_events, [ev])


if __name__ == "__main__":
    unittest.main()
