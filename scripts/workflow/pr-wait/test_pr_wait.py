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

    def test_commit_status_description_and_chromatic_human_gate(self) -> None:
        raw_statuses = json.dumps(
            {
                "statuses": [
                    {
                        "context": "UI Review",
                        "state": "pending",
                        "target_url": "https://www.chromatic.com/review?appId=1&number=256",
                        "description": "Waiting for changes to be reviewed",
                    },
                    {
                        "context": "UI Tests",
                        "state": "pending",
                        "target_url": "https://chromatic.com/build?appId=1&number=99",
                        "description": "Building Storybook",
                    },
                    {
                        "context": "UI Review",
                        "state": "pending",
                        "target_url": "https://evil-chromatic.com/review",
                        "description": "Waiting for review",
                    },
                    {
                        "context": "UI Tests",
                        "state": "pending",
                        "target_url": "https://www.chromatic.com/build?appId=1&number=100",
                        "description": "",
                    },
                    {
                        "context": "UI Tests",
                        "state": "pending",
                        "target_url": "https://www.chromatic.com/build?appId=1&number=101",
                        "description": "12 changes accepted as baselines",
                    },
                    {
                        "context": "Storybook Publish",
                        "state": "pending",
                        "target_url": "https://www.chromatic.com/build?appId=1&number=102",
                        "description": "Ready for review",
                    },
                ]
            }
        )
        parsed = pw.parse_commit_statuses(raw_statuses)
        self.assertEqual(parsed[0]["description"], "Waiting for changes to be reviewed")
        self.assertTrue(pw._is_human_gate_status(parsed[0]))
        self.assertFalse(pw._is_human_gate_status(parsed[1]))  # active: building
        self.assertFalse(pw._is_human_gate_status(parsed[2]))  # spoofed host
        self.assertFalse(pw._is_human_gate_status(parsed[3]))  # empty description
        self.assertTrue(pw._is_human_gate_status(parsed[4]))   # changes accepted
        self.assertFalse(pw._is_human_gate_status(parsed[5]))  # non UI Review/Tests context
        self.assertFalse(
            pw._is_human_gate_status(
                {
                    "context": "UI Review",
                    "state": "pending",
                    "targetUrl": "javascript://www.chromatic.com/%0aalert(1)",
                    "description": "Waiting for changes to be reviewed",
                }
            )
        )
        self.assertFalse(
            pw._is_human_gate_status(
                {
                    "context": "UI Review",
                    "state": "pending",
                    "targetUrl": "http://www.chromatic.com/review?appId=1",
                    "description": "Waiting for changes to be reviewed",
                }
            )
        )

        for active_desc in ("In progress", "Queued for build", "Uploading assets", "Capturing snapshots", "Running tests"):
            self.assertFalse(
                pw._is_human_gate_status(
                    {
                        "context": "UI Tests",
                        "state": "pending",
                        "targetUrl": "https://www.chromatic.com/build?appId=1",
                        "description": active_desc,
                    }
                )
            )

        # Full run_pr_wait waits 2 stable polls after non-gated checks finish, then exits 0 as awaiting-human.
        meta_ok = '{"number":256,"headRefOid":"abc123456789","reviewDecision":"APPROVED","mergeStateStatus":"BLOCKED","mergeable":"MERGEABLE"}'
        checks_ok = json.dumps({"check_runs": [{"id": 1, "name": "ci", "status": "completed", "conclusion": "success"}]})
        empty_threads = '{"data":{"repository":{"pullRequest":{"author":{"login":"dev"},"reviewThreads":{"nodes":[]}}}}}'
        status_active = json.dumps(
            {
                "statuses": [
                    {
                        "context": "UI Tests",
                        "state": "pending",
                        "target_url": "https://www.chromatic.com/build?appId=1&number=99",
                        "description": "Capturing snapshots",
                    }
                ]
            }
        )
        status_gate = json.dumps(
            {
                "statuses": [
                    {
                        "context": "UI Review",
                        "state": "pending",
                        "target_url": "https://www.chromatic.com/review?appId=1&number=256",
                        "description": "26 changes awaiting review",
                    }
                ]
            }
        )
        status_gate_changed = json.dumps(
            {
                "statuses": [
                    {
                        "context": "UI Review",
                        "state": "pending",
                        "target_url": "https://www.chromatic.com/review?appId=1&number=256",
                        "description": "27 unreviewed changes",
                    }
                ]
            }
        )
        poll_seq = [status_active, status_gate, status_gate_changed, status_gate_changed]
        poll_idx = {"i": 0}

        def gate_handler(_c: str, args: list[str]) -> wr.WorkflowCommandResult:
            if args[:2] == ["pr", "view"]:
                return wr.WorkflowCommandResult(0, meta_ok, "")
            if any("check-runs" in a for a in args):
                return wr.WorkflowCommandResult(0, checks_ok, "")
            if any("/status" in a for a in args):
                val = poll_seq[min(poll_idx["i"], len(poll_seq) - 1)]
                poll_idx["i"] += 1
                return wr.WorkflowCommandResult(0, val, "")
            return wr.WorkflowCommandResult(0, empty_threads, "")

        clock = FakeClock()
        rt, out, _ = _make_runtime(gate_handler, clock)
        code = pw.run_pr_wait(rt, pr_number=256, timeout_sec=120, interval_sec=10)
        self.assertEqual(code, 0)
        self.assertEqual(poll_idx["i"], 4)  # active + gate v1 + gate v2 (reset) + gate v2 (confirmed)
        joined = "\n".join(out)
        self.assertIn("wait result: awaiting-human (exit 0,", joined)
        self.assertIn("Awaiting human action:", joined)
        self.assertIn("27 unreviewed changes", joined)
        self.assertIn("https://www.chromatic.com/review?appId=1&number=256", joined)
        self.assertIn("Next action:", joined)
        self.assertIn("Stop polling", joined)

        # Human-gate-only with unconfirmed awaiting-reviewer thread runs comment-wait, emits Warnings:, and exits 0.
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
                                        "isOutdated": False,
                                        "path": "ui.tsx",
                                        "line": 12,
                                        "comments": {"nodes": [{"databaseId": 77, "author": {"login": "dev"}, "body": "addressed"}]},
                                    }
                                ]
                            },
                        }
                    }
                }
            }
        )
        clock_cw = FakeClock()
        rt_cw, out_cw, _ = _make_runtime(
            lambda _c, args: wr.WorkflowCommandResult(
                0,
                meta_ok
                if args[:2] == ["pr", "view"]
                else (checks_ok if any("check-runs" in a for a in args) else (status_gate if any("/status" in a for a in args) else unconfirmed_threads)),
                "",
            ),
            clock_cw,
        )
        code_cw = pw.run_pr_wait(rt_cw, pr_number=256, timeout_sec=120, interval_sec=10, comment_wait_sec=15)
        self.assertEqual(code_cw, 0)
        joined_cw = "\n".join(out_cw)
        self.assertIn("wait result: awaiting-human (exit 0,", joined_cw)
        self.assertIn("Warnings:", joined_cw)
        self.assertIn("1 awaiting-reviewer thread(s) still unconfirmed after 15s comment wait: ui.tsx:12", joined_cw)
        self.assertIn("Awaiting human action:", joined_cw)
        self.assertIn("Next action:", joined_cw)
        self.assertGreaterEqual(clock_cw.current_ms, 25_000.0)  # 10s confirm + 15s comment wait

        # Overall timeout expiring during comment wait after 2 stable human-gate polls still emits Warnings: and exits 0.
        clock_cw_to = FakeClock()
        rt_cw_to, out_cw_to, _ = _make_runtime(
            lambda _c, args: wr.WorkflowCommandResult(
                0,
                meta_ok
                if args[:2] == ["pr", "view"]
                else (checks_ok if any("check-runs" in a for a in args) else (status_gate if any("/status" in a for a in args) else unconfirmed_threads)),
                "",
            ),
            clock_cw_to,
        )
        code_cw_to = pw.run_pr_wait(rt_cw_to, pr_number=256, timeout_sec=20, interval_sec=10, comment_wait_sec=120)
        self.assertEqual(code_cw_to, 0)
        joined_cw_to = "\n".join(out_cw_to)
        self.assertIn("wait result: awaiting-human (exit 0,", joined_cw_to)
        self.assertIn("Warnings:", joined_cw_to)
        self.assertIn("still unconfirmed after 120s comment wait: ui.tsx:12", joined_cw_to)
        self.assertIn("Next action:", joined_cw_to)

        # Human-gate-only with needs-reply thread exits 0 immediately after 2 stable polls without comment-wait sleep.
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
                                        "path": "ui.tsx",
                                        "line": 20,
                                        "comments": {"nodes": [{"databaseId": 88, "author": {"login": "rev"}, "body": "check contrast"}]},
                                    }
                                ]
                            },
                        }
                    }
                }
            }
        )
        clock_nr = FakeClock()
        rt_nr, out_nr, _ = _make_runtime(
            lambda _c, args: wr.WorkflowCommandResult(
                0,
                meta_ok
                if args[:2] == ["pr", "view"]
                else (checks_ok if any("check-runs" in a for a in args) else (status_gate if any("/status" in a for a in args) else needs_reply_threads)),
                "",
            ),
            clock_nr,
        )
        code_nr = pw.run_pr_wait(rt_nr, pr_number=256, timeout_sec=120, interval_sec=10, comment_wait_sec=60)
        self.assertEqual(code_nr, 0)
        self.assertEqual(clock_nr.current_ms, 10_000.0)  # only the 10s confirmation poll
        joined_nr = "\n".join(out_nr)
        self.assertIn("wait result: awaiting-human (exit 0,", joined_nr)
        self.assertIn("Needs-reply threads:", joined_nr)
        self.assertIn("Next action:", joined_nr)

        # Failed commit status prints description too.
        status_fail = json.dumps(
            {
                "statuses": [
                    {
                        "context": "UI Tests",
                        "state": "failure",
                        "target_url": "https://www.chromatic.com/build?appId=1&number=7",
                        "description": "Build failed",
                    }
                ]
            }
        )
        rt_f, out_f, _ = _make_runtime(
            lambda _c, args: wr.WorkflowCommandResult(
                0,
                meta_ok
                if args[:2] == ["pr", "view"]
                else (checks_ok if any("check-runs" in a for a in args) else (status_fail if any("/status" in a for a in args) else empty_threads)),
                "",
            ),
            FakeClock(),
        )
        self.assertEqual(pw.run_pr_wait(rt_f, pr_number=256, timeout_sec=60, interval_sec=10), 1)
        self.assertIn("Build failed", "\n".join(out_f))

        # Timeout after only 1 human-gate poll returns timed-out (exit 3), not awaiting-human (exit 0).
        clock_1p = FakeClock()

        def gate_timeout_handler(_c: str, args: list[str]) -> wr.WorkflowCommandResult:
            if args[:2] == ["pr", "view"]:
                return wr.WorkflowCommandResult(0, meta_ok, "")
            if any("check-runs" in a for a in args):
                return wr.WorkflowCommandResult(0, checks_ok, "")
            if any("/status" in a for a in args):
                return wr.WorkflowCommandResult(0, status_gate, "")
            return wr.WorkflowCommandResult(0, empty_threads, "")

        rt_1p, out_1p, _ = _make_runtime(gate_timeout_handler, clock_1p)
        code_1p = pw.run_pr_wait(rt_1p, pr_number=256, timeout_sec=1, interval_sec=10)
        self.assertEqual(code_1p, 3)
        self.assertIn("wait result: timed-out (exit 3,", "\n".join(out_1p))

        # Deadline expiring right on poll 1 with a human gate also returns timed-out (exit 3).
        clock_p1_exp = FakeClock()

        def gate_exp_on_poll1(_c: str, args: list[str]) -> wr.WorkflowCommandResult:
            if args[:2] == ["pr", "view"]:
                return wr.WorkflowCommandResult(0, meta_ok, "")
            if any("check-runs" in a for a in args):
                return wr.WorkflowCommandResult(0, checks_ok, "")
            if any("/status" in a for a in args):
                clock_p1_exp.sleep(5000.0)
                return wr.WorkflowCommandResult(0, status_gate, "")
            return wr.WorkflowCommandResult(0, empty_threads, "")

        rt_p1_exp, out_p1_exp, _ = _make_runtime(gate_exp_on_poll1, clock_p1_exp)
        code_p1_exp = pw.run_pr_wait(rt_p1_exp, pr_number=256, timeout_sec=2, interval_sec=10)
        self.assertEqual(code_p1_exp, 3)
        self.assertIn("wait result: timed-out (exit 3,", "\n".join(out_p1_exp))

        # Brand-new human gate appearing after an empty poll resets stability and waits for confirmation.
        status_empty = '{"statuses":[]}'
        empty_then_gate = [status_empty, status_gate, status_gate]
        etg_idx = {"i": 0}

        def empty_then_gate_handler(_c: str, args: list[str]) -> wr.WorkflowCommandResult:
            if args[:2] == ["pr", "view"]:
                return wr.WorkflowCommandResult(0, meta_ok, "")
            if any("check-runs" in a for a in args):
                return wr.WorkflowCommandResult(0, checks_ok, "")
            if any("/status" in a for a in args):
                val = empty_then_gate[min(etg_idx["i"], len(empty_then_gate) - 1)]
                etg_idx["i"] += 1
                return wr.WorkflowCommandResult(0, val, "")
            return wr.WorkflowCommandResult(0, empty_threads, "")

        clock_etg = FakeClock()
        rt_etg, out_etg, _ = _make_runtime(empty_then_gate_handler, clock_etg)
        code_etg = pw.run_pr_wait(rt_etg, pr_number=256, timeout_sec=120, interval_sec=10)
        self.assertEqual(code_etg, 0)
        self.assertEqual(etg_idx["i"], 3)  # empty + gateA (reset) + gateA (confirmed)
        self.assertIn("wait result: awaiting-human (exit 0,", "\n".join(out_etg))

        # Changed gateB observed as deadline expires after gateA was confirmed returns timed-out (exit 3).
        gate_change_seq = [status_gate, status_gate, status_gate_changed]
        gc_idx = {"i": 0}
        clock_gc = FakeClock()

        def gate_change_timeout_handler(_c: str, args: list[str]) -> wr.WorkflowCommandResult:
            if args[:2] == ["pr", "view"]:
                return wr.WorkflowCommandResult(0, meta_ok, "")
            if any("check-runs" in a for a in args):
                return wr.WorkflowCommandResult(0, checks_ok, "")
            if any("/status" in a for a in args):
                idx = gc_idx["i"]
                gc_idx["i"] += 1
                if idx == 2:
                    clock_gc.sleep(10_000.0)  # advance past timeout_sec=25 during poll 3
                return wr.WorkflowCommandResult(0, gate_change_seq[min(idx, len(gate_change_seq) - 1)], "")
            return wr.WorkflowCommandResult(0, unconfirmed_threads, "")

        rt_gc, out_gc, _ = _make_runtime(gate_change_timeout_handler, clock_gc)
        code_gc = pw.run_pr_wait(rt_gc, pr_number=256, timeout_sec=25, interval_sec=10, comment_wait_sec=120)
        self.assertEqual(code_gc, 3)
        self.assertEqual(gc_idx["i"], 3)
        self.assertIn("wait result: timed-out (exit 3,", "\n".join(out_gc))

    def test_pr_wait_retries_transient_5xx_and_flushes_on_sigterm(self) -> None:
        import signal
        from unittest.mock import patch

        meta_ok = '{"number":5,"headRefOid":"abcdef123456","reviewDecision":"APPROVED","mergeStateStatus":"CLEAN","mergeable":"MERGEABLE"}'
        checks_ok = json.dumps({"check_runs": [{"id": 1, "name": "ci", "status": "completed", "conclusion": "success"}]})
        empty_threads = '{"data":{"repository":{"pullRequest":{"author":{"login":"dev"},"reviewThreads":{"nodes":[]}}}}}'
        calls = {"threads": 0}

        def retry_handler(_c: str, args: list[str]) -> wr.WorkflowCommandResult:
            if args[:2] == ["pr", "view"]:
                return wr.WorkflowCommandResult(0, meta_ok, "")
            if any("check-runs" in a for a in args):
                return wr.WorkflowCommandResult(0, checks_ok, "")
            if any("/status" in a for a in args):
                return wr.WorkflowCommandResult(0, '{"statuses":[]}', "")
            calls["threads"] += 1
            if calls["threads"] == 1:
                return wr.WorkflowCommandResult(1, "", "gh: HTTP 502 Bad Gateway")
            return wr.WorkflowCommandResult(0, empty_threads, "")

        clock = FakeClock()
        rt, out, _ = _make_runtime(retry_handler, clock)
        self.assertEqual(pw.run_pr_wait(rt, pr_number=5, timeout_sec=60, interval_sec=10, comment_wait_sec=0), 0)
        self.assertEqual(calls["threads"], 3)  # 1 failed + 1 retry on poll 1, 1 on poll 2
        self.assertIn("wait result: green", "\n".join(out))

        # SIGTERM during sleep flushes latest snapshot and exits 143, restoring handler.
        registered: dict[int, object] = {}
        restored: list[tuple[int, object]] = []
        orig_handler = object()

        def fake_signal(sig: int, handler: object) -> object:
            if sig == signal.SIGTERM:
                if handler is orig_handler:
                    restored.append((sig, handler))
                else:
                    registered[sig] = handler
            return orig_handler

        checks_pending = json.dumps({"check_runs": [{"id": 1, "name": "build", "status": "in_progress"}]})
        clock_sig = FakeClock()

        def sleep_triggers_sigterm(ms: float) -> None:
            clock_sig.sleep(ms)
            h = registered.get(signal.SIGTERM)
            if callable(h):
                h(signal.SIGTERM, None)

        base_sig = wr.WorkflowIoRuntime(
            lambda _c, args, _o=None: wr.WorkflowCommandResult(
                0,
                meta_ok
                if args[:2] == ["pr", "view"]
                else (checks_pending if any("check-runs" in a for a in args) else ('{"statuses":[]}' if any("/status" in a for a in args) else empty_threads)),
                "",
            ),
            lambda m: out_sig.append(m),
            lambda _m: None,
            "/tmp",
        )
        out_sig: list[str] = []
        rt_sig = pw.PrWaitRuntime(base=base_sig, now_fn=clock_sig.now, sleep_fn=sleep_triggers_sigterm)
        with patch.object(pw.signal, "signal", side_effect=fake_signal):
            code_sig = pw.run_pr_wait(rt_sig, pr_number=5, timeout_sec=120, interval_sec=10)
        self.assertEqual(code_sig, 143)
        self.assertEqual(len(restored), 1)
        joined_sig = "\n".join(out_sig)
        self.assertIn("wait result: interrupted (exit 143,", joined_sig)
        self.assertIn("Still pending:", joined_sig)

        # SIGTERM during transient 502 retry sleep immediately aborts with exit 143 and no extra gh calls.
        retry_sig_calls = {"threads": 0}
        registered_retry: dict[int, object] = {}
        restored_retry: list[tuple[int, object]] = []
        orig_retry_handler = object()

        def fake_retry_signal(sig: int, handler: object) -> object:
            if sig == signal.SIGTERM:
                if handler is orig_retry_handler:
                    restored_retry.append((sig, handler))
                else:
                    registered_retry[sig] = handler
            return orig_retry_handler

        clock_retry_sig = FakeClock()
        out_retry_sig: list[str] = []

        def sleep_sigterm_during_retry(ms: float) -> None:
            clock_retry_sig.sleep(ms)
            h = registered_retry.get(signal.SIGTERM)
            if callable(h):
                h(signal.SIGTERM, None)

        def retry_sig_exec(
            _c: str, args: list[str], _o: wr.WorkflowCommandOptions | None = None
        ) -> wr.WorkflowCommandResult:
            if args[:2] == ["pr", "view"]:
                return wr.WorkflowCommandResult(0, meta_ok, "")
            if any("check-runs" in a for a in args):
                return wr.WorkflowCommandResult(0, checks_ok, "")
            if any("/status" in a for a in args):
                return wr.WorkflowCommandResult(0, '{"statuses":[]}', "")
            retry_sig_calls["threads"] += 1
            return wr.WorkflowCommandResult(1, "", "gh: HTTP 502 Bad Gateway")

        base_retry_sig = wr.WorkflowIoRuntime(retry_sig_exec, out_retry_sig.append, lambda _m: None, "/tmp")
        rt_retry_sig = pw.PrWaitRuntime(
            base=base_retry_sig, now_fn=clock_retry_sig.now, sleep_fn=sleep_sigterm_during_retry
        )
        with patch.object(pw.signal, "signal", side_effect=fake_retry_signal):
            code_retry_sig = pw.run_pr_wait(rt_retry_sig, pr_number=5, timeout_sec=120, interval_sec=10)
        self.assertEqual(code_retry_sig, 143)
        self.assertEqual(retry_sig_calls["threads"], 1)
        self.assertEqual(len(restored_retry), 1)
        self.assertIn("wait result: interrupted (exit 143,", "\n".join(out_retry_sig))

        # SIGTERM arriving during _fetch_failed_check_detail returns interrupted (143) and skips remaining checks.
        checks_two_failed = json.dumps(
            {
                "check_runs": [
                    {"id": 101, "name": "c1", "status": "completed", "conclusion": "failure", "html_url": "https://u/1"},
                    {"id": 102, "name": "c2", "status": "completed", "conclusion": "failure", "html_url": "https://u/2"},
                ]
            }
        )
        registered_detail: dict[int, object] = {}
        restored_detail: list[tuple[int, object]] = []
        orig_detail_handler = object()
        detail_calls: list[str] = []
        out_detail_sig: list[str] = []

        def fake_detail_signal(sig: int, handler: object) -> object:
            if sig == signal.SIGTERM:
                if handler is orig_detail_handler:
                    restored_detail.append((sig, handler))
                else:
                    registered_detail[sig] = handler
            return orig_detail_handler

        def detail_sig_exec(
            _c: str, args: list[str], _o: wr.WorkflowCommandOptions | None = None
        ) -> wr.WorkflowCommandResult:
            if args[:2] == ["pr", "view"]:
                return wr.WorkflowCommandResult(0, meta_ok, "")
            if any("check-runs/101" in a for a in args):
                detail_calls.append(args[1])
                h = registered_detail.get(signal.SIGTERM)
                if callable(h):
                    h(signal.SIGTERM, None)
                return wr.WorkflowCommandResult(0, '{"output":{"title":"F","summary":"S"}}', "")
            if any("check-runs/102" in a for a in args):
                detail_calls.append(args[1])
                return wr.WorkflowCommandResult(0, '{"output":{"title":"F2","summary":"S2"}}', "")
            if any("check-runs" in a for a in args):
                return wr.WorkflowCommandResult(0, checks_two_failed, "")
            if any("/status" in a for a in args):
                return wr.WorkflowCommandResult(0, '{"statuses":[]}', "")
            return wr.WorkflowCommandResult(0, empty_threads, "")

        rt_detail_sig = pw.PrWaitRuntime(
            base=wr.WorkflowIoRuntime(detail_sig_exec, out_detail_sig.append, lambda _m: None, "/tmp"),
            now_fn=FakeClock().now,
            sleep_fn=FakeClock().sleep,
        )
        with patch.object(pw.signal, "signal", side_effect=fake_detail_signal):
            code_detail_sig = pw.run_pr_wait(rt_detail_sig, pr_number=5, timeout_sec=60, interval_sec=10)
        self.assertEqual(code_detail_sig, 143)
        self.assertFalse(any("check-runs/102" in c for c in detail_calls))
        self.assertEqual(len(restored_detail), 1)
        self.assertIn("wait result: interrupted (exit 143,", "\n".join(out_detail_sig))

    def test_pr_wait_sigterm_cancels_active_subprocess_promptly(self) -> None:
        import os
        import signal
        import sys
        import threading
        import time

        base_real = wr.create_base_workflow_runtime()
        out: list[str] = []

        def sleeping_exec(
            cmd: str, args: list[str], opts: wr.WorkflowCommandOptions | None = None
        ) -> wr.WorkflowCommandResult:
            if cmd == "gh" and args[:2] == ["pr", "view"]:
                return base_real.exec(
                    sys.executable, ["-c", "import time; time.sleep(10)"], opts
                )
            return wr.WorkflowCommandResult(0, "", "")

        rt = pw.PrWaitRuntime(
            base=wr.WorkflowIoRuntime(sleeping_exec, out.append, lambda _m: None, "/tmp")
        )
        prev_handler = signal.getsignal(signal.SIGTERM)
        timer = threading.Timer(0.15, lambda: os.kill(os.getpid(), signal.SIGTERM))
        started = time.monotonic()
        timer.start()
        try:
            code = pw.run_pr_wait(rt, pr_number=5, timeout_sec=10, interval_sec=1)
        finally:
            timer.cancel()
        elapsed = time.monotonic() - started
        self.assertEqual(code, 143)
        self.assertLess(elapsed, 2.0)
        self.assertIn("wait result: interrupted (exit 143,", "\n".join(out))
        self.assertIs(signal.getsignal(signal.SIGTERM), prev_handler)

        # _fetch_failed_check_detail respects pre-set cancel_event without spawning commands.
        detail_calls: list[list[str]] = []

        def spy_exec(
            _cmd: str, args: list[str], _opts: wr.WorkflowCommandOptions | None = None
        ) -> wr.WorkflowCommandResult:
            detail_calls.append(args)
            return wr.WorkflowCommandResult(0, '{"output":{"title":"T","summary":"S"}}', "")

        rt_spy = pw.PrWaitRuntime(
            base=wr.WorkflowIoRuntime(spy_exec, lambda _m: None, lambda _m: None, "/tmp"),
            now_fn=FakeClock().now,
            sleep_fn=FakeClock().sleep,
        )
        cancelled = threading.Event()
        cancelled.set()
        self.assertIsNone(
            pw._fetch_failed_check_detail(rt_spy, 101, 1000.0, cancel_event=cancelled)
        )
        self.assertEqual(detail_calls, [])


if __name__ == "__main__":
    unittest.main()
