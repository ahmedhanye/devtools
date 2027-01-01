"""Unit tests for ticket_start.py."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from collections.abc import Callable
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ticket_start as ts
import workflow_runtime as wr


def _make_runtime(
    handler: Callable[[str, list[str], wr.WorkflowCommandOptions | None], wr.WorkflowCommandResult],
    *,
    existing_paths: set[str] | None = None,
    is_stderr_tty: bool = False,
) -> tuple[ts.TicketStartRuntime, list[str], list[str], list[str]]:
    stdout: list[str] = []
    stderr: list[str] = []
    created_dirs: list[str] = []
    exists = existing_paths or set()
    base = wr.WorkflowIoRuntime(handler, stdout.append, stderr.append, "/home/dev", is_stderr_tty=is_stderr_tty)
    return (
        ts.TicketStartRuntime(
            base=base,
            path_exists=lambda p: p in exists,
            mkdir=created_dirs.append,
            canonical_path=lambda p: p,
        ),
        stdout,
        stderr,
        created_dirs,
    )


def _preflight_json(
    *,
    state: str = "OPEN",
    labels: list[str] | None = None,
    linked: str | None = "42-my-ticket",
    blockers: list[dict[str, object]] | None = None,
    blockers_next: bool = False,
    sub_issues: list[dict[str, object]] | None = None,
    subs_next: bool = False,
    assignees: list[str] | None = None,
) -> str:
    return json.dumps(
        {
            "data": {
                "viewer": {"login": "dev"},
                "repository": {
                    "planningStatuses": {"nodes": [{"id": "S1", "name": "In progress"}]},
                    "projectsV2": {
                        "nodes": [
                            {
                                "id": "PVT_TEST",
                                "number": 8,
                                "title": "DevTools",
                                "closed": False,
                                "field": {
                                    "id": "FIELD_TEST",
                                    "options": [
                                        {"id": "OPT_TODO", "name": "Todo"},
                                        {"id": "OPT_PROG", "name": "In Progress"},
                                        {"id": "OPT_REV", "name": "In Review"},
                                        {"id": "OPT_DONE", "name": "Done"},
                                    ],
                                },
                            }
                        ]
                    },
                    "issue": {
                        "id": "I_42",
                        "number": 42,
                        "title": "Do thing",
                        "state": state,
                        "url": "https://github.com/o/r/issues/42",
                        "labels": {"nodes": [{"name": lbl} for lbl in (labels or [])]},
                        "assignees": {"nodes": [{"login": a} for a in (assignees or [])]},
                        "linkedBranches": {"nodes": [{"ref": {"name": linked}}] if linked else []},
                        "blockedBy": {
                            "pageInfo": {"hasNextPage": blockers_next, "endCursor": "c1" if blockers_next else None},
                            "nodes": blockers or [],
                        },
                        "subIssues": {
                            "pageInfo": {"hasNextPage": subs_next, "endCursor": "s1" if subs_next else None},
                            "nodes": sub_issues or [],
                        },
                        "projectItems": {"nodes": [{"id": "PI_42", "project": {"id": "PVT_TEST"}}]},
                        "parent": {"id": "I_1", "number": 1, "state": "OPEN", "projectItems": {"nodes": [{"id": "PI_1", "project": {"id": "PVT_TEST"}}]}},
                    },
                },
            }
        }
    )


class TicketStartTests(unittest.TestCase):
    def test_parse_refs_args_and_linked_branch(self) -> None:
        self.assertEqual(ts.parse_issue_reference("42"), (42, None))
        self.assertEqual(ts.parse_issue_reference("#42"), (42, None))
        self.assertEqual(
            ts.parse_issue_reference("https://github.com/Org/Repo/issues/42/?x=1#top"),
            (42, "org/repo"),
        )
        for bad in ("0", "#0", "https://example.com/42", "abc"):
            with self.assertRaises(RuntimeError):
                ts.parse_issue_reference(bad)

        self.assertTrue(ts.parse_args(["--help"])["help"])
        usage = ts.format_usage()
        for expected in (
            "primary clone on main",
            "~/worktrees/<repo_name>/<branch_name>",
            "workflow.config.json",
            "postCreateCmd",
            "parent Spec status",
        ):
            self.assertIn(expected, usage)
        self.assertNotIn("--with-parent", usage)
        self.assertEqual(
            ts.parse_args(["42", "--dry-run", "--no-project"]),
            {"issue_input": "42", "dry_run": True, "no_project": True, "help": False},
        )
        for bad_argv in ([], ["--bad"], ["1", "2"]):
            with self.assertRaises(RuntimeError):
                ts.parse_args(bad_argv)
        self.assertEqual(ts.parse_linked_branch("\nfeat-branch\torigin\n"), "feat-branch")
        self.assertIsNone(ts.parse_linked_branch("\n  \n"))

        with tempfile.TemporaryDirectory() as tmp:
            rt = ts.create_default_runtime({"HOME": tmp}, is_stderr_tty=False)
            self.assertEqual(rt.home_dir, tmp)
            self.assertTrue(rt.path_exists(tmp))
            new_dir = str(Path(tmp) / "sub")
            rt.mkdir(new_dir)
            self.assertTrue(rt.path_exists(new_dir))
            self.assertTrue(rt.canonical_path(new_dir).endswith("sub"))

    def test_dry_run_and_validation_guards(self) -> None:
        def make_handler(
            *,
            toplevel: str = "/repo",
            common: str = "/repo/.git",
            status: str = "",
            branch: str = "main",
            origin: str = "https://github.com/o/r.git",
            worktrees: str = "worktree /repo\nHEAD 1\nbranch refs/heads/main\n\n",
            preflight: str | None = None,
        ) -> Callable[[str, list[str], wr.WorkflowCommandOptions | None], wr.WorkflowCommandResult]:
            def handler(cmd: str, args: list[str], _o: object = None) -> wr.WorkflowCommandResult:
                if cmd == "git" and "--show-toplevel" in args:
                    return wr.WorkflowCommandResult(0, toplevel + "\n", "")
                if cmd == "git" and "--git-common-dir" in args:
                    return wr.WorkflowCommandResult(0, common + "\n", "")
                if cmd == "git" and args[:2] == ["status", "--short"]:
                    return wr.WorkflowCommandResult(0, status, "")
                if cmd == "git" and args[0] == "symbolic-ref":
                    return wr.WorkflowCommandResult(0 if branch else 1, branch, "")
                if cmd == "git" and args[:2] == ["remote", "get-url"]:
                    return wr.WorkflowCommandResult(0, origin + "\n", "")
                if cmd == "git" and args[:2] == ["worktree", "list"]:
                    return wr.WorkflowCommandResult(0, worktrees, "")
                if cmd == "gh" and "graphql" in args:
                    if any("after=c1" in a for a in args):
                        return wr.WorkflowCommandResult(0, '{"data":{"repository":{"issue":{"blockedBy":{"pageInfo":{"hasNextPage":false},"nodes":[]}}}}}', "")
                    if any("after=s1" in a for a in args):
                        return wr.WorkflowCommandResult(0, '{"data":{"repository":{"issue":{"subIssues":{"pageInfo":{"hasNextPage":false},"nodes":[{"number":9,"state":"OPEN"}]}}}}}', "")
                    return wr.WorkflowCommandResult(0, preflight or _preflight_json(), "")
                if cmd == "gh" and args[:2] == ["auth", "status"]:
                    return wr.WorkflowCommandResult(0, "Token scopes: 'project'", "")
                if cmd == "gh" and args[:2] == ["issue", "develop"] and "--list" in args:
                    return wr.WorkflowCommandResult(0, "42-from-list\n", "")
                if cmd == "gh" and args[:2] == ["issue", "develop"]:
                    return wr.WorkflowCommandResult(0, "https://github.com/o/r/tree/42-created\n", "")
                return wr.WorkflowCommandResult(0, "", "")
            return handler

        # Bad issue ref returns 2.
        rt_bad, _, err_bad, _ = _make_runtime(make_handler())
        self.assertEqual(ts.run_ticket_start(["not-an-issue"], rt_bad), 2)
        self.assertIn("Invalid issue reference", err_bad[0])

        # Linked worktree, dirty clone, wrong branch, bad origin, repo mismatch.
        for kw, expected in (
            ({"toplevel": "/wt"}, "not from a linked worktree"),
            ({"status": "M a.ts\n"}, "uncommitted changes"),
            ({"branch": "feat"}, "not main"),
            ({"origin": "local"}, "unable to parse GitHub repository"),
        ):
            rt_e, _, err_e, _ = _make_runtime(make_handler(**kw))
            self.assertEqual(ts.run_ticket_start(["42"], rt_e), 1)
            self.assertIn(expected, err_e[0])

        rt_mm, _, err_mm, _ = _make_runtime(make_handler())
        self.assertEqual(ts.run_ticket_start(["https://github.com/other/repo/issues/42"], rt_mm), 1)
        self.assertIn("does not match origin repository", err_mm[0])

        # Closed issue and open blockers.
        rt_cl, _, err_cl, _ = _make_runtime(make_handler(preflight=_preflight_json(state="CLOSED")))
        self.assertEqual(ts.run_ticket_start(["42", "--dry-run"], rt_cl), 1)
        self.assertIn("is CLOSED", err_cl[0])

        rt_bl, _, err_bl, _ = _make_runtime(
            make_handler(
                preflight=_preflight_json(
                    blockers=[{"number": 7, "title": "Blocker", "state": "OPEN"}], blockers_next=True
                )
            )
        )
        self.assertEqual(ts.run_ticket_start(["42", "--dry-run"], rt_bl), 1)
        self.assertIn("open blockers", err_bl[0])

        # Dry-run with spec sub-issues pagination, no linked branch, --no-project.
        rt_dr, out_dr, _, _ = _make_runtime(
            make_handler(
                preflight=_preflight_json(
                    labels=["type:spec"],
                    linked=None,
                    sub_issues=[{"number": 8, "state": "OPEN"}],
                    subs_next=True,
                )
            ),
            is_stderr_tty=True,
        )
        self.assertEqual(ts.run_ticket_start(["42", "--dry-run", "--no-project"], rt_dr), 0)
        self.assertIn("Open sub-issues: 2", out_dr[0])
        self.assertIn("Project: skipped (--no-project)", out_dr[0])

        # Dry-run reusing existing worktree with/without node_modules.
        rt_re, out_re, _, _ = _make_runtime(
            make_handler(worktrees="worktree /wt/42\nHEAD 1\nbranch refs/heads/42-my-ticket\n\n"),
            existing_paths={"/wt/42/node_modules"},
        )
        self.assertEqual(ts.run_ticket_start(["42", "--dry-run"], rt_re), 0)
        self.assertIn("skip bun install --frozen-lockfile --prefer-offline", out_re[0])

        # Full run creating new worktree + project update + self assign.
        rt_ok, out_ok, err_ok, dirs = _make_runtime(
            make_handler(preflight=_preflight_json(linked=None))
        )
        self.assertEqual(ts.run_ticket_start(["42"], rt_ok), 0)
        self.assertIn("Branch: 42-created", out_ok[0])
        self.assertEqual(err_ok, [])
        self.assertTrue(dirs)

        # Full run reusing worktree without node_modules and --no-project + already assigned.
        rt_r2, out_r2, _, _ = _make_runtime(
            make_handler(
                worktrees="worktree /wt/42\nHEAD 1\nbranch refs/heads/42-my-ticket\n\n",
                assignees=["dev"],
            )
            if False
            else make_handler(
                worktrees="worktree /wt/42\nHEAD 1\nbranch refs/heads/42-my-ticket\n\n",
                preflight=_preflight_json(assignees=["dev"]),
            )
        )
        self.assertEqual(ts.run_ticket_start(["42", "--no-project"], rt_r2), 0)
        self.assertIn("setup completed", out_r2[0])

        # Existing worktree with node_modules + project update failure path.
        def proj_fail(cmd: str, args: list[str], o: object = None) -> wr.WorkflowCommandResult:
            if cmd == "gh" and any("setIssueStatus" in a or "updateProjectV2ItemFieldValue" in a for a in args):
                return wr.WorkflowCommandResult(1, "", "boom")
            return make_handler(
                worktrees="worktree /wt/42\nHEAD 1\nbranch refs/heads/42-my-ticket\n\n"
            )(cmd, args, o)

        rt_pf, out_pf, err_pf, _ = _make_runtime(proj_fail, existing_paths={"/wt/42/node_modules"})
        self.assertEqual(ts.run_ticket_start(["42"], rt_pf), 1)
        self.assertIn("update failed (see stderr)", out_pf[0])
        self.assertIn("Project status update failed", err_pf[0])

        # Target path exists outside registered worktrees.
        rt_ext, _, err_ext, _ = _make_runtime(
            make_handler(), existing_paths={"/home/dev/worktrees/repo/42-my-ticket"}
        )
        self.assertEqual(ts.run_ticket_start(["42"], rt_ext), 1)
        self.assertIn("already exists outside registered worktrees", err_ext[0])

        # Resolve linked branch via --list fallback.
        def list_fallback(cmd: str, args: list[str], o: object = None) -> wr.WorkflowCommandResult:
            if cmd == "gh" and args[:2] == ["issue", "develop"] and "--list" not in args:
                return wr.WorkflowCommandResult(0, "created ok\n", "")
            return make_handler(preflight=_preflight_json(linked=None))(cmd, args, o)

        rt_lf, out_lf, _, _ = _make_runtime(list_fallback)
        self.assertEqual(ts.run_ticket_start(["42", "--no-project"], rt_lf), 0)
        self.assertIn("42-from-list", out_lf[0])

        # Cover missing/malformed preflight issue, missing parent fields, missing linked branch, missing issue node on paginate, canonicalPath OSError.
        self.assertIsNone(ts._parse_project_target({"id": "only"}))
        rt_ni, _, err_ni, _ = _make_runtime(make_handler(preflight='{"data":{"repository":{}}}'))
        self.assertEqual(ts.run_ticket_start(["42", "--dry-run"], rt_ni), 1)
        self.assertIn("was not found", err_ni[0])
        rt_bi, _, err_bi, _ = _make_runtime(make_handler(preflight='{"data":{"repository":{"issue":{"id":"x"}}}}'))
        self.assertEqual(ts.run_ticket_start(["42", "--dry-run"], rt_bi), 1)
        self.assertIn("Unexpected GraphQL issue shape", err_bi[0])

        def empty_list(cmd: str, args: list[str], o: object = None) -> wr.WorkflowCommandResult:
            if cmd == "gh" and args[:2] == ["issue", "develop"] and "--list" in args:
                return wr.WorkflowCommandResult(0, "\n", "")
            if cmd == "gh" and args[:2] == ["issue", "develop"]:
                return wr.WorkflowCommandResult(0, "ok\n", "")
            return make_handler(preflight=_preflight_json(linked=None))(cmd, args, o)

        rt_el, _, err_el, _ = _make_runtime(empty_list)
        self.assertEqual(ts.run_ticket_start(["42", "--no-project"], rt_el), 1)
        self.assertIn("Failed to resolve linked branch", err_el[0])

        rt_pg, _, _, _ = _make_runtime(
            lambda _c, _a, _o=None: wr.WorkflowCommandResult(0, '{"data":{"repository":{}}}', "")
        )
        ts._paginate_issue_connection(
            rt_pg, owner="o", name="r", issue_number=1, field="blockedBy", page_size=20,
            selection="number", initial_connection={"pageInfo": {"hasNextPage": True, "endCursor": "c"}, "nodes": []},
            cwd="/repo", on_page=lambda _n: None,
        )
        from unittest.mock import patch
        with patch("os.path.realpath", side_effect=OSError("fail")):
            self.assertEqual(ts.create_default_runtime().canonical_path("/x"), "/x")

    def test_custom_and_empty_post_create_cmd(self) -> None:
        from unittest.mock import patch

        ctx = {
            "primaryClone": "/repo",
            "originNwo": "o/r",
            "worktrees": [
                {"path": "/wt/42", "branch": "42-my-ticket"},
            ],
        }
        preflight = {
            "issue": {
                "id": "I_42",
                "number": 42,
                "title": "Do thing",
                "state": "OPEN",
                "url": "https://github.com/o/r/issues/42",
                "labels": [],
                "assignees": [],
                "linkedBranch": "42-my-ticket",
                "openBlockers": [],
                "openSubIssueCount": None,
            }
        }
        empty_cfg = wr.WorkflowConfig(
            project=wr.WorkflowProjectConfig(enabled=False),
            ticket_start=wr.TicketStartConfig(post_create_cmd=(), post_create_check_path=None),
        )
        rt_empty, _, _, _ = _make_runtime(
            lambda _c, _a, _o=None: wr.WorkflowCommandResult(0, "", "")
        )
        dry_empty = ts._build_dry_run_output(preflight, ctx, False, rt_empty, empty_cfg)
        self.assertIn("no setup command", dry_empty)
        self.assertIn("disabled in workflow.config.json", dry_empty)

        custom_cfg = wr.WorkflowConfig(
            project=wr.WorkflowProjectConfig(enabled=False),
            ticket_start=wr.TicketStartConfig(
                post_create_cmd=("npm", "ci"),
                post_create_check_path="vendor",
            ),
        )
        calls: list[tuple[str, list[str]]] = []

        def record_handler(
            cmd: str, args: list[str], _o: object = None
        ) -> wr.WorkflowCommandResult:
            calls.append((cmd, list(args)))
            return wr.WorkflowCommandResult(0, "", "")

        rt_custom, _, _, _ = _make_runtime(record_handler)
        dry_custom = ts._build_dry_run_output(preflight, ctx, True, rt_custom, custom_cfg)
        self.assertIn("run npm ci (vendor missing)", dry_custom)
        res = ts._prepare_branch_and_worktree(rt_custom, 42, "42-my-ticket", ctx, custom_cfg)
        self.assertEqual(res["depsAction"], "setup completed")
        self.assertIn(("npm", ["ci"]), calls)

        with patch.object(wr, "load_workflow_config", return_value=empty_cfg):
            rt_e2, _, _, _ = _make_runtime(record_handler)
            res_empty = ts._prepare_branch_and_worktree(
                rt_e2, 42, "42-my-ticket", ctx, empty_cfg
            )
            self.assertEqual(res_empty["depsAction"], "no setup command")

    def test_preflight_paginates_projects_v2_and_matches_global_id(self) -> None:
        page1 = json.dumps(
            {
                "data": {
                    "viewer": {"login": "dev"},
                    "repository": {
                        "planningStatuses": {"nodes": []},
                        "projectsV2": {
                            "pageInfo": {"hasNextPage": True, "endCursor": "p2"},
                            "nodes": [
                                {
                                    "id": "PVT_OTHER",
                                    "number": 8,
                                    "title": "Other",
                                    "closed": False,
                                    "field": {"id": "F1", "options": [{"id": "O1", "name": "In Progress"}]},
                                }
                            ],
                        },
                        "issue": {
                            "id": "I_42",
                            "number": 42,
                            "title": "Do thing",
                            "state": "OPEN",
                            "url": "https://github.com/o/r/issues/42",
                            "labels": {"nodes": []},
                            "assignees": {"nodes": []},
                            "linkedBranches": {"nodes": []},
                            "blockedBy": {"pageInfo": {"hasNextPage": False}, "nodes": []},
                            "subIssues": {"pageInfo": {"hasNextPage": False}, "nodes": []},
                            "projectItems": {
                                "nodes": [
                                    {"id": "PI_WRONG", "project": {"id": "PVT_OTHER", "number": 8}},
                                    {"id": "PI_TARGET", "project": {"id": "PVT_TARGET", "number": 8}},
                                ]
                            },
                            "parent": {
                                "id": "I_1",
                                "number": 1,
                                "state": "OPEN",
                                "projectItems": {"nodes": [{"id": "PI_PARENT", "project": {"id": "PVT_TARGET"}}]},
                            },
                        },
                    },
                }
            }
        )
        page2 = json.dumps(
            {
                "data": {
                    "repository": {
                        "projectsV2": {
                            "pageInfo": {"hasNextPage": False, "endCursor": None},
                            "nodes": [
                                {
                                    "id": "PVT_TARGET",
                                    "number": 8,
                                    "title": "DevTools",
                                    "closed": False,
                                    "field": {"id": "F2", "options": [{"id": "O2", "name": "In Progress"}]},
                                }
                            ],
                        }
                    }
                }
            }
        )

        def handler(_cmd: str, args: list[str], _o: object = None) -> wr.WorkflowCommandResult:
            if any("after=p2" in a for a in args):
                return wr.WorkflowCommandResult(0, page2, "")
            return wr.WorkflowCommandResult(0, page1, "")

        rt, _, _, _ = _make_runtime(handler)
        preflight = ts._fetch_preflight(
            rt,
            "o/r",
            42,
            True,
            "/repo",
            project_config=wr.WorkflowProjectConfig(enabled=True, title="DevTools"),
        )
        self.assertIsNotNone(preflight["projectMeta"])
        self.assertEqual(preflight["projectMeta"].id, "PVT_TARGET")
        self.assertEqual(preflight["issueTarget"].project_item_id, "PI_TARGET")
        self.assertEqual(preflight["parentTarget"].project_item_id, "PI_PARENT")


if __name__ == "__main__":
    unittest.main()
