"""Unit tests for pr_wait.py."""

from __future__ import annotations

import json
import sys
import unittest
from collections.abc import Callable
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pr_wait as pw
import workflow_runtime as wr


class FakeClock:
    def __init__(self, start_ms: float = 0.0) -> None:
        self.current_ms = start_ms
        self.sleeps: list[float] = []

    def now(self) -> float:
        return self.current_ms

    def sleep(self, ms: float) -> None:
        self.sleeps.append(ms)
        self.current_ms += ms


def _make_runtime(
    handler: Callable[[str, list[str]], wr.WorkflowCommandResult],
    clock: FakeClock | None = None,
) -> tuple[pw.PrWaitRuntime, list[str], list[str]]:
    stdout: list[str] = []
    stderr: list[str] = []
    base = wr.WorkflowIoRuntime(
        lambda c, a, _o=None: handler(c, a), stdout.append, stderr.append, "/tmp"
    )
    return (
        pw.PrWaitRuntime(
            base=base,
            now_fn=clock.now if clock else None,
            sleep_fn=clock.sleep if clock else None,
        ),
        stdout,
        stderr,
    )


class PrWaitTests(unittest.TestCase):
    def test_parsers_and_deduplication(self) -> None:
        raw_checks = "\n".join(
            [
                json.dumps(
                    {
                        "check_runs": [
                            {
                                "id": 10,
                                "name": "ci",
                                "status": "completed",
                                "conclusion": "failure",
                                "started_at": "2026-01-01T00:00:00Z",
                                "completed_at": "2026-01-01T00:01:00Z",
                                "html_url": "https://ci/10",
                                "check_suite": {"id": 1},
                            },
                            {
                                "id": 20,
                                "name": "ci",
                                "status": "completed",
                                "conclusion": "success",
                                "started_at": "2026-01-01T00:02:00Z",
                                "html_url": "https://ci/20",
                                "check_suite": {"id": 1},
                            },
                            {
                                "id": 0,
                                "name": "app-check",
                                "status": "completed",
                                "conclusion": "skipped",
                                "started_at": "2026-01-01T00:00:00Z",
                                "app": {"slug": "bot"},
                            },
                            {
                                "id": 0,
                                "name": "app-check",
                                "status": "completed",
                                "conclusion": "neutral",
                                "started_at": "2026-01-01T00:05:00Z",
                                "app": {"slug": "bot"},
                            },
                            {
                                "id": 0,
                                "name": "",
                                "status": "in_progress",
                                "started_at": "bad-date",
                            },
                            {
                                "id": 0,
                                "name": "plain",
                                "status": "completed",
                                "conclusion": None,
                            },
                        ]
                    }
                )
            ]
        )
        runs = pw.parse_check_runs(raw_checks)
        deduped = pw.deduplicate_check_runs(runs)
        self.assertEqual(len(deduped), 4)

        raw_statuses = json.dumps(
            {
                "statuses": [
                    {"context": "lint", "state": "pending", "target_url": ""},
                    {"context": "deploy", "state": "failure", "target_url": "https://d"},
                    "skip",
                ]
            }
        )
        ev = pw.evaluate_wait_state(runs, pw.parse_commit_statuses(raw_statuses))
        self.assertTrue(ev["stillRunning"])
        self.assertEqual(ev["passedCount"], 1)
        self.assertEqual(ev["skippedCount"], 1)
        self.assertEqual(len(ev["failedChecks"]), 1)
        self.assertEqual(len(ev["failedStatuses"]), 1)

        with self.assertRaisesRegex(RuntimeError, "Invalid PR metadata"):
            pw.parse_pr_metadata("[]")
        self.assertEqual(pw.parse_commit_statuses('{"statuses":"nope"}'), [])

    def test_classify_review_threads_buckets_and_reactions(self) -> None:
        raw = json.dumps(
            {
                "data": {
                    "repository": {
                        "pullRequest": {
                            "author": {"login": "dev"},
                            "reviewThreads": {
                                "nodes": [
                                    {"isResolved": True},
                                    {
                                        "isResolved": False,
                                        "isOutdated": True,
                                        "path": "a.py",
                                        "line": None,
                                        "originalLine": 7,
                                        "comments": {
                                            "nodes": [
                                                {
                                                    "databaseId": 11,
                                                    "author": {"login": "dev"},
                                                    "body": "fixed",
                                                    "reactions": {
                                                        "nodes": [
                                                            "bad",
                                                            {"content": "EYES", "user": {"login": "rev"}},
                                                            {"content": "THUMBS_UP", "user": {"login": "rev"}},
                                                        ]
                                                    },
                                                }
                                            ]
                                        },
                                    },
                                    {
                                        "isResolved": False,
                                        "isOutdated": False,
                                        "path": "",
                                        "comments": {
                                            "nodes": [
                                                {
                                                    "databaseId": 12,
                                                    "author": {"login": "dev"},
                                                    "body": "ping",
                                                    "reactions": {"nodes": []},
                                                }
                                            ]
                                        },
                                    },
                                    {
                                        "isResolved": False,
                                        "isOutdated": True,
                                        "path": "b.py",
                                        "line": 3,
                                        "comments": {
                                            "nodes": [
                                                {
                                                    "databaseId": 13,
                                                    "author": {"login": "rev"},
                                                    "body": "fix this\nplease",
                                                }
                                            ]
                                        },
                                    },
                                ]
                            },
                        }
                    }
                }
            }
        )
        tc = pw.classify_review_threads(raw)
        self.assertEqual(tc["unresolvedThreads"], 3)
        self.assertEqual(tc["acknowledgedAwaitingThreads"], 1)
        self.assertEqual(tc["unconfirmedAwaitingThreads"], 1)
        self.assertEqual(tc["needsReplyThreads"], 1)
        self.assertEqual(tc["needsReplyDetails"][0]["location"], "b.py:3")

    def test_run_pr_wait_green_failure_timeout_and_comment_wait(self) -> None:
        meta_ok = '{"number":5,"headRefOid":"abcdef123456","reviewDecision":"APPROVED","mergeStateStatus":"CLEAN","mergeable":"MERGEABLE"}'
        checks_ok = json.dumps({"check_runs": [{"id": 1, "name": "ci", "status": "completed", "conclusion": "success"}]})
        unconfirmed_threads = json.dumps(
            {
                "data": {
                    "repository": {
                        "pullRequest": {
                            "author": {"login": "dev"},
                            "reviewThreads": {
                                "nodes": [
                                    {
                                        "isResolved": False,
                                        "isOutdated": True,
                                        "path": "a.py",
                                        "line": 1,
                                        "comments": {"nodes": [{"databaseId": 1, "author": {"login": "dev"}, "body": "done"}]},
                                    }
                                ]
                            },
                        }
                    }
                }
            }
        )

        # 1. Green with settle + comment wait timeout warning.
        clock = FakeClock()
        rt, out, _ = _make_runtime(
            lambda _c, args: wr.WorkflowCommandResult(
                0,
                meta_ok
                if args[:2] == ["pr", "view"]
                else (
                    checks_ok
                    if any("check-runs" in a for a in args)
                    else ('{"statuses":[]}' if any("/status" in a for a in args) else unconfirmed_threads)
                ),
                "",
            ),
            clock,
        )
        code = pw.run_pr_wait(rt, pr_number=5, timeout_sec=60, interval_sec=10, settle_sec=2, comment_wait_sec=5)
        self.assertEqual(code, 0)
        self.assertIn("wait result: green", "\n".join(out))
        self.assertIn("still unconfirmed after 5s", "\n".join(out))

        # 2. Failed check with annotation enrichment.
        checks_fail = json.dumps(
            {"check_runs": [{"id": 99, "name": "test", "status": "completed", "conclusion": "failure", "html_url": "https://u"}]}
        )
        ann_json = json.dumps(
            [
                "bad",
                *[{"path": "x.py", "start_line": i, "annotation_level": "failure", "message": f"m{i}"} for i in range(6)],
            ]
        )
        needs_reply_threads = json.dumps(
            {
                "data": {
                    "repository": {
                        "pullRequest": {
                            "author": {"login": "dev"},
                            "reviewThreads": {
                                "nodes": [
                                    {
                                        "isResolved": False,
                                        "isOutdated": False,
                                        "path": "z.py",
                                        "line": 9,
                                        "comments": {"nodes": [{"databaseId": 9, "author": {"login": "rev"}, "body": "l1\nl2"}]},
                                    }
                                ]
                            },
                        }
                    }
                }
            }
        )
        clock2 = FakeClock()
        rt_f, out_f, _ = _make_runtime(
            lambda _c, args: wr.WorkflowCommandResult(
                0,
                meta_ok
                if args[:2] == ["pr", "view"]
                else (
                    '{"output":{"title":"Fail","summary":"Oops"}}'
                    if any(a.endswith("check-runs/99") for a in args)
                    else (
                        ann_json
                        if any("annotations" in a for a in args)
                        else (
                            checks_fail
                            if any("check-runs" in a for a in args)
                            else ('{"statuses":[{"context":"s","state":"error","target_url":"https://s"}]}' if any("/status" in a for a in args) else needs_reply_threads)
                        )
                    )
                ),
                "",
            ),
            clock2,
        )
        self.assertEqual(pw.run_pr_wait(rt_f, pr_number=5, timeout_sec=60, interval_sec=10), 1)
        joined_f = "\n".join(out_f)
        self.assertIn("Title: Fail", joined_f)
        self.assertIn("Summary: Oops", joined_f)
        self.assertIn("Failed commit statuses:", joined_f)
        self.assertIn("Needs-reply threads:", joined_f)

        # 3. Auto-detect PR errors & timeout.
        rt_det, _, _ = _make_runtime(lambda _c, _a: wr.WorkflowCommandResult(0, "", ""))
        with self.assertRaisesRegex(RuntimeError, "detached HEAD"):
            pw.run_pr_wait(rt_det)
        rt_nopr, _, _ = _make_runtime(
            lambda c, _a: wr.WorkflowCommandResult(0, "feat\n" if c == "git" else "", "")
        )
        with self.assertRaisesRegex(RuntimeError, "No open pull request"):
            pw.run_pr_wait(rt_nopr)

        # Pending then timeout on WorkflowCommandTimeoutError.
        clock3 = FakeClock()
        rt_to, out_to, _ = _make_runtime(
            lambda _c, _a: wr.WorkflowCommandResult(124, "", "timeout", timed_out=True), clock3
        )
        self.assertEqual(pw.run_pr_wait(rt_to, pr_number=5, timeout_sec=5), 3)
        self.assertIn("wait result: timed-out", "\n".join(out_to))

        # Pending check polling and deadline expiry.
        clock4 = FakeClock()
        rt_pend, out_pend, _ = _make_runtime(
            lambda _c, args: wr.WorkflowCommandResult(
                0,
                meta_ok
                if args[:2] == ["pr", "view"]
                else (
                    json.dumps({"check_runs": [{"id": 1, "name": "ci", "status": "in_progress"}]})
                    if any("check-runs" in a for a in args)
                    else '{"statuses":[]}'
                ),
                "",
            ),
            clock4,
        )
        self.assertEqual(pw.run_pr_wait(rt_pend, pr_number=5, timeout_sec=10, interval_sec=10), 3)
        self.assertIn("Still pending:", "\n".join(out_pend))

        # Default clock/sleep seam coverage (0s timeout exits immediately without sleeping).
        rt_def, out_def, _ = _make_runtime(
            lambda _c, _a: wr.WorkflowCommandResult(0, meta_ok, "")
        )
        self.assertEqual(pw.run_pr_wait(rt_def, pr_number=5, timeout_sec=0), 3)
        self.assertIn("timed-out", "\n".join(out_def))

        # Head SHA change resets stable_polls and needs-reply exits after 2 stable polls.
        meta_seq = [
            '{"number":5,"headRefOid":"aaa1111"}',
            '{"number":5,"headRefOid":"bbb2222"}',
            '{"number":5,"headRefOid":"bbb2222"}',
        ]
        idx = {"i": 0}

        def seq_handler(_c: str, args: list[str]) -> wr.WorkflowCommandResult:
            if args[:2] == ["pr", "view"]:
                val = meta_seq[min(idx["i"], len(meta_seq) - 1)]
                idx["i"] += 1
                return wr.WorkflowCommandResult(0, val, "")
            if any("check-runs" in a for a in args):
                return wr.WorkflowCommandResult(0, checks_ok, "")
            if any("/status" in a for a in args):
                return wr.WorkflowCommandResult(0, '{"statuses":[]}', "")
            return wr.WorkflowCommandResult(0, needs_reply_threads, "")

        clock5 = FakeClock()
        rt_seq, out_seq, _ = _make_runtime(seq_handler, clock5)
        self.assertEqual(pw.run_pr_wait(rt_seq, pr_number=5, timeout_sec=60, interval_sec=5), 0)
        self.assertIn("Needs-reply threads:", "\n".join(out_seq))

        # Also cover default sleep_ms, stderr forwarding, invalid timestamp, fallback order tie-break, reaction edges, explicit PR lookup, timeout edge cases.
        rt_def2, _, err_def2 = _make_runtime(lambda _c, _a: wr.WorkflowCommandResult(0, meta_ok, ""))
        rt_def2.write_stderr("note")
        self.assertEqual(err_def2, ["note"])
        rt_def2.sleep_ms(0)
        self.assertIsNone(pw._parse_ts_ms(""))
        self.assertIsNone(pw._parse_ts_ms("not-a-date"))
        self.assertTrue(
            pw._is_newer_check_run(
                {"id": 0, "startedAt": "", "completedAt": ""},
                {"id": 0, "startedAt": "", "completedAt": ""},
                2,
                1,
            )
        )
        self.assertFalse(pw._has_positive_reviewer_reaction({"reactions": {"nodes": "bad"}}, "dev"))
        rt_autopr, out_auto, _ = _make_runtime(
            lambda c, a: wr.WorkflowCommandResult(0, "feat\n" if c == "git" else ("42\n" if a[:2] == ["pr", "list"] else meta_ok), "")
        )
        self.assertEqual(pw.run_pr_wait(rt_autopr, timeout_sec=0), 3)
        self.assertIn("PR #42", "\n".join(out_auto))
        self.assertEqual(pw._evaluate_poll_outcome(evaluation={"stillRunning": True, "failedChecks": [], "failedStatuses": []}, thread_counts={"unconfirmedAwaitingThreads": 0, "needsReplyThreads": 0}, stable_polls=0, comment_window_start_ms=None, comment_wait_ms=0, now_ms=10, deadline_ms=10, interval_ms=5)["kind"], "timed-out")
        self.assertEqual(pw._evaluate_poll_outcome(evaluation={"stillRunning": False, "failedChecks": [], "failedStatuses": []}, thread_counts={"unconfirmedAwaitingThreads": 1, "needsReplyThreads": 0}, stable_polls=0, comment_window_start_ms=None, comment_wait_ms=0, now_ms=10, deadline_ms=10, interval_ms=5)["commentWaitTimedOut"], True)
        self.assertEqual(pw._format_human_report({"prNumber": 1, "metadata": {"headRefOid": "a", "reviewDecision": "", "mergeStateStatus": "", "mergeable": ""}, "threadCounts": {"unresolvedThreads": 0, "needsReplyThreads": 0, "awaitingReviewerThreads": 0, "needsReplyDetails": []}, "evaluation": {"passedCount": 0, "failedStatuses": [], "skippedCount": 0, "pendingChecks": [], "totalCheckCount": 0, "pendingReasons": []}, "failedChecks": [{"id": 1, "name": "c", "conclusion": "failure", "url": "", "detail": None}], "warnings": [], "status": "failed", "exitCode": 1, "elapsedSec": 0}).splitlines()[0].startswith("PR #1"), True)

        # Cover check detail with non-dict annotation item and deadline reached mid-poll.
        clock_ann = FakeClock(0.0)
        rt_ann_bad, _, _ = _make_runtime(
            lambda _c, a: wr.WorkflowCommandResult(
                0,
                '{"output":{"title":"T","summary":"S"}}' if any("annotations" not in x and "check-runs/5" in x for x in a) else '["bad",{"path":"p","start_line":1,"message":"m"}]',
                "",
            ),
            clock_ann,
        )
        self.assertIsNotNone(pw._fetch_failed_check_detail(rt_ann_bad, 5, 100))

        tick = {"n": 0.0}
        def advancing_now() -> float:
            tick["n"] += 10.0
            return tick["n"]
        rt_mid, _, _ = _make_runtime(
            lambda _c, _a: wr.WorkflowCommandResult(0, meta_ok, ""),
            clock=type("C", (), {"now": staticmethod(advancing_now), "sleep": staticmethod(lambda _m: None)})(),
        )
        self.assertEqual(pw.run_pr_wait(rt_mid, pr_number=5, timeout_sec=0.015), 3)

        # Cover remaining line in deadline expiry after meta call.
        tick2 = {"n": 0.0}
        def tick_after_meta() -> float:
            val = tick2["n"]
            tick2["n"] = 10000.0
            return val
        rt_late, _, _ = _make_runtime(
            lambda _c, a: wr.WorkflowCommandResult(0, meta_ok if a[:2] == ["pr", "view"] else checks_ok, ""),
            clock=type("C2", (), {"now": staticmethod(tick_after_meta), "sleep": staticmethod(lambda _m: None)})(),
        )
        self.assertEqual(pw.run_pr_wait(rt_late, pr_number=5, timeout_sec=5), 3)

        # Cover outcome == "timed-out" after pending poll completes past deadline.
        tick3 = {"n": 0.0}
        def tick_on_eval() -> float:
            val = tick3["n"]
            tick3["n"] += 2000.0
            return val
        rt_p_late, _, _ = _make_runtime(
            lambda _c, a: wr.WorkflowCommandResult(
                0,
                meta_ok
                if a[:2] == ["pr", "view"]
                else (json.dumps({"check_runs": [{"id": 1, "name": "ci", "status": "in_progress"}]}) if any("check-runs" in x for x in a) else '{"statuses":[]}'),
                "",
            ),
            clock=type("C3", (), {"now": staticmethod(tick_on_eval), "sleep": staticmethod(lambda _m: None)})(),
        )
        self.assertEqual(pw.run_pr_wait(rt_p_late, pr_number=5, timeout_sec=7), 3)

        # Cover check detail error and empty output handling.
        rt_cd, _, _ = _make_runtime(lambda _c, _a: wr.WorkflowCommandResult(0, "{}", ""), FakeClock(0.0))
        self.assertIsNone(pw._fetch_failed_check_detail(rt_cd, 0, 100))
        self.assertIsNone(pw._fetch_failed_check_detail(rt_cd, 5, 100))
        rt_cde, _, _ = _make_runtime(lambda _c, _a: wr.WorkflowCommandResult(1, "", "err"), FakeClock(0.0))
        self.assertIsNone(pw._fetch_failed_check_detail(rt_cde, 5, 100))

    def test_parse_ts_ms_supports_py310_z_suffix(self) -> None:
        from datetime import datetime
        from unittest.mock import patch

        real_fromiso = datetime.fromisoformat

        class Py310Datetime:
            @staticmethod
            def fromisoformat(raw: str) -> datetime:
                if raw.endswith(("Z", "z")):
                    raise ValueError(f"Invalid isoformat string: {raw!r}")
                return real_fromiso(raw)

        with patch.object(pw, "datetime", Py310Datetime):
            expected = pw._parse_ts_ms("2026-01-01T00:00:00+00:00")
            self.assertIsNotNone(expected)
            self.assertEqual(pw._parse_ts_ms("2026-01-01T00:00:00Z"), expected)
            self.assertEqual(pw._parse_ts_ms("2026-01-01T00:00:00z"), expected)
            self.assertIsNone(pw._parse_ts_ms("Z"))

    def test_failed_check_enrichment_recomputes_remaining_deadline(self) -> None:
        meta_ok = '{"number":5,"headRefOid":"abcdef123456","reviewDecision":"APPROVED","mergeStateStatus":"CLEAN","mergeable":"MERGEABLE"}'
        checks_fail = json.dumps(
            {
                "check_runs": [
                    {"id": 1, "name": "c1", "status": "completed", "conclusion": "failure"},
                    {"id": 2, "name": "c2", "status": "completed", "conclusion": "failure"},
                ]
            }
        )
        clock = FakeClock(0.0)
        enrich_calls: list[tuple[str, float | None]] = []

        def exec_fn(
            _cmd: str, args: list[str], opts: wr.WorkflowCommandOptions | None = None
        ) -> wr.WorkflowCommandResult:
            if args[:2] == ["pr", "view"]:
                return wr.WorkflowCommandResult(0, meta_ok, "")
            if args[:2] == ["api", "repos/{owner}/{repo}/check-runs/1"] or any(
                "check-runs/1/annotations" in a or a.endswith("check-runs/2") or "check-runs/2/annotations" in a
                for a in args
            ):
                enrich_calls.append((args[1], opts.timeout_ms if opts else None))
                clock.current_ms += 6000.0
                if "annotations" in args[1]:
                    return wr.WorkflowCommandResult(0, "[]", "")
                return wr.WorkflowCommandResult(0, '{"output":{"title":"Fail","summary":"s"}}', "")
            if any("check-runs" in a for a in args):
                return wr.WorkflowCommandResult(0, checks_fail, "")
            if any("/status" in a for a in args):
                return wr.WorkflowCommandResult(0, '{"statuses":[]}', "")
            return wr.WorkflowCommandResult(
                0,
                '{"data":{"repository":{"pullRequest":{"author":{"login":"dev"},"reviewThreads":{"nodes":[]}}}}}',
                "",
            )

        base = wr.WorkflowIoRuntime(exec_fn, lambda _m: None, lambda _m: None, "/tmp")
        rt = pw.PrWaitRuntime(base=base, now_fn=clock.now, sleep_fn=clock.sleep)
        exit_code = pw.run_pr_wait(rt, pr_number=5, timeout_sec=10, interval_sec=5)
        self.assertEqual(exit_code, 1)
        self.assertEqual(
            enrich_calls,
            [
                ("repos/{owner}/{repo}/check-runs/1", 10000.0),
                ("repos/{owner}/{repo}/check-runs/1/annotations?per_page=10", 4000.0),
            ],
        )
        self.assertEqual(clock.current_ms, 12000.0)

        # Call 1 consuming entire budget skips annotations call completely.
        clock2 = FakeClock(0.0)
        ann_called = {"yes": False}

        def exhaust_fn(
            _cmd: str, args: list[str], _opts: wr.WorkflowCommandOptions | None = None
        ) -> wr.WorkflowCommandResult:
            if "annotations" in args[1]:
                ann_called["yes"] = True
                return wr.WorkflowCommandResult(0, "[]", "")
            clock2.current_ms += 100.0
            return wr.WorkflowCommandResult(0, '{"output":{"title":"T","summary":"S"}}', "")

        rt2 = pw.PrWaitRuntime(
            base=wr.WorkflowIoRuntime(exhaust_fn, lambda _m: None, lambda _m: None, "/tmp"),
            now_fn=clock2.now,
            sleep_fn=clock2.sleep,
        )
        self.assertEqual(
            pw._fetch_failed_check_detail(rt2, 1, 50.0),
            {"title": "T", "summary": "S", "annotations": []},
        )
        self.assertFalse(ann_called["yes"])


if __name__ == "__main__":
    unittest.main()
