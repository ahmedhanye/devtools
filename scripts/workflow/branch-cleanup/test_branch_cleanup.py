"""Unit tests for branch_cleanup.py."""

from __future__ import annotations

import io
import json
import sys
import unittest
from collections.abc import Callable
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import branch_cleanup as bc
import workflow_runtime as wr


def _make_runtime(
    handler: Callable[[str, list[str], wr.WorkflowCommandOptions | None], wr.WorkflowCommandResult],
    *,
    confirm: bool = True,
    is_tty: bool = True,
    env: dict[str, str | None] | None = None,
) -> tuple[bc.BranchCleanupRuntime, list[str], list[str]]:
    stdout: list[str] = []
    stderr: list[str] = []
    base = wr.WorkflowIoRuntime(handler, stdout.append, stderr.append, "/home/dev")
    return (
        bc.BranchCleanupRuntime(
            base=base,
            prompt_confirm=lambda _q: confirm,
            is_stdout_tty=is_tty,
            is_stdin_tty=is_tty,
            env=env or {},
        ),
        stdout,
        stderr,
    )


class BranchCleanupTests(unittest.TestCase):
    def test_parse_args_and_helpers(self) -> None:
        self.assertEqual(
            bc.parse_args(["-y", "--dry-run", "--no-fetch", "--help"]),
            {"yes": True, "dry_run": True, "no_fetch": True, "help": True},
        )
        usage = bc.format_usage()
        for expected in ("LEFTHOOK=0", "squash-merge", "headRefOid", "active worktree"):
            self.assertIn(expected, usage)
        with self.assertRaisesRegex(RuntimeError, "Unknown argument"):
            bc.parse_args(["--bogus"])
        self.assertEqual(bc.extract_github_nwo("https://github.com/o/r.git"), "o/r")
        self.assertEqual(bc.extract_github_nwo("ssh://git@github.com/o/r"), "o/r")
        self.assertEqual(bc.extract_github_nwo("git@github.com:o/r.git"), "o/r")
        self.assertIsNone(bc.extract_github_nwo("invalid"))
        self.assertTrue(bc.read_confirm_prompt("Go? ", input_stream=io.StringIO("YES\n"), output_stream=io.StringIO()))
        self.assertFalse(bc.read_confirm_prompt("Go? ", input_stream=io.StringIO("no\n"), output_stream=io.StringIO()))
        rt_def = bc.create_default_runtime({"HOME": "/tmp/x"})
        self.assertEqual(rt_def.home_dir, "/tmp/x")

    def test_parsers(self) -> None:
        wts = bc.parse_worktree_porcelain(
            "worktree /repo\nHEAD aaa\nbranch refs/heads/main\n\n"
            "worktree /wt2\nHEAD bbb\ndetached\nlocked reason\n\n"
        )
        self.assertEqual(len(wts), 2)
        self.assertTrue(wts[1]["detached"])
        self.assertTrue(wts[1]["locked"])

        branches = bc.parse_local_branches_output(
            "main\taaa\torigin/main\t\nfeat\tbbb\torigin/feat\t[ahead 2]\n\n\tbbb\t\t\n"
        )
        self.assertEqual(branches[1]["aheadOfUpstream"], 2)
        self.assertIsNone(branches[0]["aheadOfUpstream"] or None)

        gql = json.dumps(
            {
                "data": {
                    "repository": {
                        "nameWithOwner": "o/r",
                        "refs": {"pageInfo": {"hasNextPage": True}, "nodes": ["bad", {"name": "a", "target": {"oid": "1"}}]},
                        "openPRs": {"pageInfo": {"hasNextPage": False}, "nodes": ["bad", {"number": 1, "headRefName": "a", "baseRefName": "main", "headRefOid": "1", "state": "OPEN"}]},
                        "recentPRs": {"nodes": "not-a-list"},
                        "recentIssues": {"nodes": [{"number": 10, "state": "CLOSED"}]},
                    }
                }
            }
        )
        parsed = bc.parse_graphql_response(gql)
        self.assertTrue(parsed["refsTruncated"])
        self.assertEqual(len(parsed["remoteRefs"]), 1)
        self.assertEqual(parsed["recentPrs"], [])
        with self.assertRaisesRegex(RuntimeError, "Invalid GitHub GraphQL"):
            bc.parse_graphql_response("{}")

    def test_classify_cleanup_plan_and_format(self) -> None:
        snapshot = {
            "nameWithOwner": "o/r",
            "activeWorktreePath": "/home/dev/active",
            "primaryWorktreePath": "/home/dev",
            "localBranches": [
                {"name": "main", "sha": "1", "upstream": "origin/main", "aheadOfUpstream": 0},
                {"name": "open-pr", "sha": "2", "upstream": None, "aheadOfUpstream": 0},
                {"name": "10-pre-open", "sha": "3", "upstream": None, "aheadOfUpstream": 0},
                {"name": "11-pre-stack", "sha": "4", "upstream": None, "aheadOfUpstream": 0},
                {"name": "12-pre-closed-local-only", "sha": "5", "upstream": None, "aheadOfUpstream": 0},
                {"name": "13-pre-closed-ahead", "sha": "6", "upstream": "origin/13-pre-closed-ahead", "aheadOfUpstream": 1},
                {"name": "14-pre-closed-clean", "sha": "7", "upstream": "origin/14-pre-closed-clean", "aheadOfUpstream": 0},
                {"name": "merged-ahead", "sha": "8", "upstream": None, "aheadOfUpstream": 0},
                {"name": "merged-clean", "sha": "9", "upstream": None, "aheadOfUpstream": 0},
                {"name": "closed-pr", "sha": "10", "upstream": None, "aheadOfUpstream": 0},
                {"name": "dirty-wt", "sha": "11", "upstream": None, "aheadOfUpstream": 0},
                {"name": "err-wt", "sha": "12", "upstream": None, "aheadOfUpstream": 0},
                {"name": "active-merged", "sha": "13", "upstream": None, "aheadOfUpstream": 0},
                {"name": "orphan", "sha": "14", "upstream": None, "aheadOfUpstream": 0},
                {"name": "locked-br", "sha": "15", "upstream": None, "aheadOfUpstream": 0},
                {"name": "split-diff", "sha": "16", "upstream": None, "aheadOfUpstream": 0},
            ],
            "remoteRefs": [
                {"name": "13-pre-closed-ahead", "sha": "6"},
                {"name": "14-pre-closed-clean", "sha": "7"},
                {"name": "merged-remote-ahead", "sha": "20"},
                {"name": "split-diff", "sha": "16"},
            ],
            "worktrees": [
                {"path": "/home/dev", "headSha": "1", "branch": "main", "detached": False, "locked": False, "isPrimary": True, "isActive": False, "isDirty": False, "statusError": False},
                {"path": "/home/dev/active", "headSha": "13", "branch": "active-merged", "detached": False, "locked": False, "isPrimary": False, "isActive": True, "isDirty": False, "statusError": False},
                {"path": "/home/dev/locked", "headSha": "15", "branch": "locked-br", "detached": False, "locked": True, "isPrimary": False, "isActive": False, "isDirty": False, "statusError": False},
                {"path": "/home/dev/dirty", "headSha": "11", "branch": "dirty-wt", "detached": False, "locked": False, "isPrimary": False, "isActive": False, "isDirty": True, "statusError": False},
                {"path": "/home/dev/err", "headSha": "12", "branch": "err-wt", "detached": False, "locked": False, "isPrimary": False, "isActive": False, "isDirty": False, "statusError": True},
                {"path": "/tmp/detached", "headSha": "99", "branch": None, "detached": True, "locked": False, "isPrimary": False, "isActive": False, "isDirty": False, "statusError": False},
                {"path": "/tmp/merged-wt", "headSha": "9", "branch": "merged-clean", "detached": False, "locked": False, "isPrimary": False, "isActive": False, "isDirty": False, "statusError": False},
            ],
            "openPrs": [
                {"number": 1, "headRefName": "open-pr", "baseRefName": "main", "headRefOid": "2", "state": "OPEN", "title": ""},
                {"number": 2, "headRefName": "11-pre-stack/part", "baseRefName": "main", "headRefOid": "4", "state": "OPEN", "title": ""},
            ],
            "recentPrs": [
                {"number": 3, "headRefName": "12-pre-closed-local-only/p", "baseRefName": "main", "headRefOid": "5", "state": "MERGED", "title": ""},
                {"number": 4, "headRefName": "13-pre-closed-ahead/p", "baseRefName": "main", "headRefOid": "6", "state": "MERGED", "title": ""},
                {"number": 5, "headRefName": "14-pre-closed-clean/p", "baseRefName": "main", "headRefOid": "7", "state": "MERGED", "title": ""},
                {"number": 6, "headRefName": "merged-ahead", "baseRefName": "main", "headRefOid": "old", "state": "MERGED", "title": ""},
                {"number": 7, "headRefName": "merged-clean", "baseRefName": "main", "headRefOid": "9", "state": "MERGED", "title": ""},
                {"number": 8, "headRefName": "closed-pr", "baseRefName": "main", "headRefOid": "10", "state": "CLOSED", "title": ""},
                {"number": 9, "headRefName": "active-merged", "baseRefName": "main", "headRefOid": "13", "state": "MERGED", "title": ""},
                {"number": 10, "headRefName": "merged-remote-ahead", "baseRefName": "main", "headRefOid": "old", "state": "MERGED", "title": ""},
                {"number": 11, "headRefName": "split-diff", "baseRefName": "main", "headRefOid": "16", "state": "MERGED", "title": ""},
            ],
            "issueStates": {10: "OPEN", 12: "CLOSED", 13: "CLOSED", 14: "CLOSED"},
            "localAheadOfRemote": set(),
            "localAheadOfMergedPr": {"merged-ahead", "split-diff"},
            "remoteAheadOfMergedPr": {"merged-remote-ahead"},
            "refsTruncated": False,
            "openPrsTruncated": False,
        }
        plan = bc.classify_cleanup_plan(snapshot)
        summary_color = bc.format_cleanup_summary(plan, color=True, home_dir="/home/dev")
        summary_plain = bc.format_cleanup_summary(plan, color=False, home_dir="")
        self.assertIn("Protected", summary_color)
        self.assertIn("Needs review", summary_plain)
        self.assertIn("Safe to delete", summary_plain)
        self.assertIn("~/active", summary_color)
        self.assertIn("(~" if False else "~ ", summary_color)
        empty_summary = bc.format_cleanup_summary(
            {"protected": {"branches": [], "worktrees": []}, "needsReview": {"branches": [], "worktrees": []}, "safe": {"branches": [], "worktrees": []}},
            color=False,
        )
        self.assertIn("(none)", empty_summary)

        # Local branch checked out in primary checkout is protected.
        snap_prim = {
            **snapshot,
            "localBranches": [{"name": "prim-b", "sha": "1", "upstream": None, "aheadOfUpstream": 0}],
            "remoteRefs": [],
            "worktrees": [
                {"path": "/home/dev", "headSha": "1", "branch": "prim-b", "detached": False, "locked": False, "isPrimary": True, "isActive": False, "isDirty": False, "statusError": False},
            ],
        }
        plan_prim = bc.classify_cleanup_plan(snap_prim)
        self.assertEqual(plan_prim["protected"]["branches"][0]["reason"], "checked out in primary checkout")

        # Active worktree on non-merged branch.
        snap_non_merged = {**snapshot, "recentPrs": []}
        plan2 = bc.classify_cleanup_plan(snap_non_merged)
        self.assertTrue(any(w["reason"] == "current worktree" for w in plan2["protected"]["worktrees"]))

        # _canonical_path fallback on OSError.
        from unittest.mock import patch
        with patch("os.path.realpath", side_effect=OSError("fail")):
            self.assertEqual(bc._canonical_path("/x"), "/x")

    def test_collect_audit_and_execute_cleanup_plan(self) -> None:
        gql = json.dumps(
            {
                "data": {
                    "repository": {
                        "nameWithOwner": "o/r",
                        "refs": {"pageInfo": {"hasNextPage": True}, "nodes": [{"name": "20-t", "target": {"oid": "rem1"}}]},
                        "openPRs": {"pageInfo": {"hasNextPage": True}, "nodes": []},
                        "recentPRs": {"nodes": [{"number": 5, "headRefName": "done", "baseRefName": "main", "headRefOid": "old", "state": "MERGED"}]},
                        "recentIssues": {"nodes": []},
                    }
                }
            }
        )

        def handler(cmd: str, args: list[str], _o: object = None) -> wr.WorkflowCommandResult:
            if cmd == "gh" and "graphql" in args:
                return wr.WorkflowCommandResult(0, gql, "")
            if cmd == "gh" and args[:2] == ["issue", "view"]:
                return wr.WorkflowCommandResult(0, '{"state":"CLOSED"}', "")
            if cmd == "git" and args[:2] == ["rev-parse", "--show-toplevel"]:
                return wr.WorkflowCommandResult(0, "/repo\n", "")
            if cmd == "git" and args[0] == "for-each-ref":
                return wr.WorkflowCommandResult(0, "main\t1\t\t\n20-t\tloc1\torigin/20-t\t\n21-same\trem1\t\t\ndone\tnew\t\t\n", "")
            if cmd == "git" and args[:2] == ["worktree", "list"]:
                return wr.WorkflowCommandResult(0, "worktree /repo\nHEAD 1\nbranch refs/heads/main\n\n", "")
            if cmd == "git" and "status" in args:
                return wr.WorkflowCommandResult(0, "", "")
            if cmd == "git" and args[0] == "rev-list":
                return wr.WorkflowCommandResult(0, "1\n", "")
            if cmd == "git" and args[0] == "merge-base":
                return wr.WorkflowCommandResult(1, "", "")
            return wr.WorkflowCommandResult(0, "", "")

        rt, stdout, stderr = _make_runtime(handler)
        code = bc.run_branch_cleanup(["--dry-run"], rt)
        self.assertEqual(code, 0)
        self.assertTrue(any("remote branches exceeded 100" in s for s in stderr))
        self.assertTrue(any("open PRs exceeded 100" in s for s in stderr))
        self.assertTrue(any("Nothing safe to delete" in s for s in stdout))

        # Truncation refusal, dry-run preview, non-TTY refusal, abort, origin mismatch.
        safe_plan = {
            "protected": {"branches": [], "worktrees": []},
            "needsReview": {"branches": [], "worktrees": []},
            "safe": {
                "branches": [
                    {"name": "b1", "location": "local & origin", "localSha": "s1", "remoteSha": "r1", "reason": "m"},
                    {"name": "b2", "location": "local", "localSha": "s2", "reason": "m"},
                ],
                "worktrees": [
                    {"path": "/wt-ok", "branch": "b3", "reason": "m"},
                    {"path": "/wt-fail", "branch": "b2", "reason": "m"},
                ],
            },
        }
        rt_exec, _out_e, _err_e = _make_runtime(handler, is_tty=False)
        self.assertEqual(
            bc.execute_cleanup_plan(safe_plan, {"yes": False, "dry_run": False, "no_fetch": True, "help": False}, "o/r", rt_exec, refs_truncated=True, open_prs_truncated=True),
            1,
        )
        self.assertEqual(
            bc.execute_cleanup_plan(safe_plan, {"yes": False, "dry_run": True, "no_fetch": True, "help": False}, "o/r", rt_exec),
            0,
        )
        self.assertEqual(
            bc.execute_cleanup_plan(safe_plan, {"yes": False, "dry_run": False, "no_fetch": True, "help": False}, "o/r", rt_exec),
            1,
        )
        rt_abort, out_a, _ = _make_runtime(handler, confirm=False, is_tty=True)
        self.assertEqual(
            bc.execute_cleanup_plan(safe_plan, {"yes": False, "dry_run": False, "no_fetch": True, "help": False}, "o/r", rt_abort),
            0,
        )
        self.assertIn("Aborted", out_a[0])

        # Origin mismatch refusal.
        rt_bad_origin, _, err_bo = _make_runtime(
            lambda _c, args, _o=None: wr.WorkflowCommandResult(
                0 if "--push" not in args else 1,
                "https://github.com/other/repo.git",
                "",
            )
        )
        self.assertEqual(
            bc.execute_cleanup_plan(safe_plan, {"yes": True, "dry_run": False, "no_fetch": True, "help": False}, "o/r", rt_bad_origin),
            1,
        )
        self.assertIn("Refusing remote deletion", err_bo[0])

        # Full execution with worktree failure, live checkout skip, local & remote delete pass/fail.
        def del_handler(_c: str, args: list[str], _o: object = None) -> wr.WorkflowCommandResult:
            if args[:2] == ["remote", "get-url"]:
                return wr.WorkflowCommandResult(0, "https://github.com/o/r.git\n", "")
            if args[:2] == ["worktree", "remove"] and "/wt-fail" in args:
                return wr.WorkflowCommandResult(1, "", "locked")
            if args[:2] == ["worktree", "list"]:
                return wr.WorkflowCommandResult(0, "worktree /live\nHEAD 1\nbranch refs/heads/b1\n\n", "")
            if args[0] == "push":
                return wr.WorkflowCommandResult(1, "", "rejected")
            return wr.WorkflowCommandResult(0, "", "")

        rt_del, out_d, err_d = _make_runtime(del_handler)
        self.assertEqual(
            bc.execute_cleanup_plan(safe_plan, {"yes": True, "dry_run": False, "no_fetch": True, "help": False}, "o/r", rt_del),
            1,
        )
        self.assertTrue(any("Removed worktree /wt-ok" in s for s in out_d))
        self.assertTrue(any("Failed to remove worktree /wt-fail" in s for s in err_d))
        self.assertTrue(any("Skipped local branch b2" in s for s in err_d))
        self.assertTrue(any("Skipped local branch b1" in s for s in err_d))
        self.assertTrue(any("Failed to delete origin branch b1" in s for s in err_d))

        # Local delete ok/fail + remote delete ok + worktree list error.
        small_plan = {
            "protected": {"branches": [], "worktrees": []},
            "needsReview": {"branches": [], "worktrees": []},
            "safe": {
                "branches": [
                    {"name": "ok-b", "location": "local & origin", "localSha": "1", "remoteSha": "1", "reason": "m"},
                    {"name": "fail-b", "location": "local", "localSha": "2", "reason": "m"},
                    {"name": "rem-only", "location": "origin", "remoteSha": "3", "reason": "m"},
                ],
                "worktrees": [],
            },
        }
        rt_mix, out_m, err_m = _make_runtime(
            lambda _c, args, _o=None: wr.WorkflowCommandResult(
                1 if "refs/heads/fail-b" in args else 0,
                "https://github.com/o/r.git" if args[:2] == ["remote", "get-url"] else "",
                "oops" if "refs/heads/fail-b" in args else "",
            )
        )
        self.assertEqual(
            bc.execute_cleanup_plan(small_plan, {"yes": True, "dry_run": False, "no_fetch": True, "help": False}, "o/r", rt_mix),
            1,
        )
        self.assertTrue(any("Deleted local branch ok-b" in s for s in out_m))
        self.assertTrue(any("Deleted origin branch ok-b" in s for s in out_m))
        self.assertTrue(any("Failed to delete local branch fail-b" in s for s in err_m))

        rt_wte, _, err_wte = _make_runtime(
            lambda _c, args, _o=None: wr.WorkflowCommandResult(
                1 if args[:2] == ["worktree", "list"] else 0,
                "https://github.com/o/r.git" if args[:2] == ["remote", "get-url"] else "",
                "wt err",
            )
        )
        self.assertEqual(
            bc.execute_cleanup_plan(small_plan, {"yes": True, "dry_run": False, "no_fetch": True, "help": False}, "o/r", rt_wte),
            1,
        )
        self.assertTrue(any("failed to re-check live worktrees" in s for s in err_wte))


if __name__ == "__main__":
    unittest.main()
