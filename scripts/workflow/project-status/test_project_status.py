"""Unit tests for project_status.py."""

from __future__ import annotations

import json
import sys
import unittest
from collections.abc import Callable
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import project_status as ps
import workflow_runtime as wr


def _make_runtime(
    handler: Callable[[str, list[str]], wr.WorkflowCommandResult],
) -> tuple[wr.WorkflowIoRuntime, list[str], list[str], list[tuple[str, list[str]]]]:
    stdout: list[str] = []
    stderr: list[str] = []
    calls: list[tuple[str, list[str]]] = []

    def exec_fn(
        cmd: str, args: list[str], _opts: wr.WorkflowCommandOptions | None = None
    ) -> wr.WorkflowCommandResult:
        calls.append((cmd, list(args)))
        return handler(cmd, args)

    return (
        wr.WorkflowIoRuntime(exec_fn, stdout.append, stderr.append, "/tmp"),
        stdout,
        stderr,
        calls,
    )


class ProjectStatusTests(unittest.TestCase):
    def test_extract_github_nwo(self) -> None:
        self.assertEqual(
            ps.extract_github_nwo("https://github.com/AhmedHanye/devtools.git"),
            "ahmedhanye/devtools",
        )
        self.assertEqual(
            ps.extract_github_nwo("ssh://git@github.com/AhmedHanye/devtools.git"),
            "ahmedhanye/devtools",
        )
        self.assertEqual(
            ps.extract_github_nwo("git@github.com:AhmedHanye/devtools"),
            "ahmedhanye/devtools",
        )
        self.assertIsNone(ps.extract_github_nwo("/local/path"))

    def test_parse_args_and_dry_run(self) -> None:
        self.assertTrue(ps.parse_args(["--help"])["help"])
        usage = ps.format_usage()
        for expected in ("projectsV2", "project.title", "project", "Done"):
            self.assertIn(expected, usage)
        self.assertIn("open issues", usage)
        self.assertEqual(
            ps.parse_args(["12", "In Progress", "--with-parent", "--dry-run"]),
            {
                "issue_number": 12,
                "status": "In Progress",
                "with_parent": True,
                "dry_run": True,
                "help": False,
            },
        )
        for bad in ([], ["12"], ["0", "Todo"], ["abc", "Todo"], ["12", "Todo", "--bad"]):
            with self.assertRaises(RuntimeError):
                ps.parse_args(bad)
        with self.assertRaisesRegex(RuntimeError, "invalid status"):
            ps.parse_args(["12", "Unknown"])

        rt, stdout, stderr, _ = _make_runtime(
            lambda _c, _a: (_ for _ in ()).throw(AssertionError("unexpected exec"))
        )
        self.assertEqual(
            ps.run_project_status_cli(["0", "Done", "--dry-run"], rt), 2
        )
        self.assertEqual(stdout, [])
        self.assertEqual(len(stderr), 1)
        stderr.clear()
        self.assertEqual(
            ps.run_project_status_cli(["12", "Done", "--with-parent", "--dry-run"], rt), 0
        )
        self.assertEqual(
            ps.run_project_status_cli(["12", "Todo", "--dry-run"], rt), 0
        )
        self.assertIn("only if already closed", stdout[0])
        self.assertIn("parent Spec of #12", stdout[2])
        self.assertEqual(stderr, [])

    def test_scope_check_and_graphql_retry_paths(self) -> None:
        rt_ok, _, _, _ = _make_runtime(
            lambda _c, _a: wr.WorkflowCommandResult(0, "Token scopes: 'repo', 'project'", "")
        )
        self.assertTrue(ps.check_project_scope(rt_ok))

        rt_fail, _, _, _ = _make_runtime(
            lambda _c, _a: wr.WorkflowCommandResult(1, "", "not logged in")
        )
        with self.assertRaisesRegex(RuntimeError, "not logged in"):
            ps.check_project_scope(rt_fail)

        self.assertTrue(ps.is_graphql_scope_error("INSUFFICIENT_SCOPES"))
        self.assertFalse(ps.is_graphql_scope_error("network timeout"))

        calls: list[str] = []

        def retry_handler(_c: str, args: list[str]) -> wr.WorkflowCommandResult:
            calls.append(args[-1])
            if "projectItems" in args[-1]:
                return wr.WorkflowCommandResult(1, "", "INSUFFICIENT_SCOPES: read:project")
            return wr.WorkflowCommandResult(0, '{"data":{}}', "")

        rt_retry, _, _, _ = _make_runtime(retry_handler)
        raw, has_items = ps.execute_scoped_issue_graphql(
            rt_retry,
            owner="o",
            name="r",
            issue_number=1,
            include_project_items=True,
            build_query=lambda wi: ps.build_project_issue_query(
                include_project_items=wi, include_parent=True, include_viewer=True
            ),
            label="test",
        )
        self.assertFalse(has_items)
        self.assertEqual(len(calls), 2)
        self.assertEqual(ps.parse_graphql_data(raw), {})

        rt_err, _, _, _ = _make_runtime(
            lambda _c, _a: wr.WorkflowCommandResult(1, "", "server error")
        )
        with self.assertRaisesRegex(RuntimeError, "server error"):
            ps.execute_scoped_issue_graphql(
                rt_err,
                owner="o",
                name="r",
                issue_number=1,
                include_project_items=True,
                build_query=lambda wi: f"q:{wi}",
                label="test",
            )
        with self.assertRaisesRegex(RuntimeError, "Unexpected GraphQL response"):
            ps.parse_graphql_data("[]")

    def test_update_project_status_full_and_edge_cases(self) -> None:
        gql_response = json.dumps(
            {
                "data": {
                    "repository": {
                        "planningStatuses": {
                            "nodes": [
                                {"id": "S_PROG", "name": "In progress"},
                                {"id": "S_DONE", "name": "Done"},
                            ]
                        },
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
                            "id": "I_10",
                            "number": 10,
                            "state": "OPEN",
                            "projectItems": {
                                "nodes": [{"id": "PI_10", "project": {"id": "PVT_TEST"}}]
                            },
                            "parent": {
                                "id": "I_1",
                                "number": 1,
                                "state": "CLOSED",
                                "projectItems": {"nodes": []},
                            },
                        },
                    }
                }
            }
        )

        def full_handler(cmd: str, args: list[str]) -> wr.WorkflowCommandResult:
            if cmd == "git":
                return wr.WorkflowCommandResult(0, "https://github.com/AhmedHanye/devtools.git\n", "")
            if cmd == "gh" and args[:2] == ["auth", "status"]:
                return wr.WorkflowCommandResult(0, "Token scopes: 'repo', 'project'", "")
            if cmd == "gh" and any("addProjectV2ItemById" in a for a in args):
                return wr.WorkflowCommandResult(0, '{"data":{"add0":{"item":{"id":"PI_1"}}}}', "")
            if cmd == "gh" and any("setIssueStatus" in a or "updateProjectV2ItemFieldValue" in a for a in args):
                return wr.WorkflowCommandResult(0, '{"data":{}}', "")
            return wr.WorkflowCommandResult(0, gql_response, "")

        rt, stdout, stderr, _ = _make_runtime(full_handler)
        code = ps.run_project_status_cli(["10", "In Progress", "--with-parent"], rt)
        self.assertEqual(code, 0)
        self.assertEqual(stderr, [])
        joined = "\n".join(stdout)
        self.assertIn("Updated #10 native status -> In progress", joined)
        self.assertIn("Updated #1 -> In Progress on Project #8 (DevTools)", joined)

        # Done on open issue skips native status; missing native status skips native status; no project scope skips project.
        snap_no_scope = ps.ProjectStatusSnapshot(
            has_project_scope=False,
            planning_statuses=[],
            issue=ps.ProjectStatusIssueTarget("I_10", 10, "OPEN", None),
            parent=ps.ProjectStatusIssueTarget("I_1", 1, "CLOSED", None),
        )
        lines = ps.update_project_status(
            rt,
            issue_number=10,
            status="Done",
            with_parent=True,
            dry_run=False,
            prefetched=snap_no_scope,
        )
        self.assertTrue(any("lacks 'project' scope" in ln for ln in lines))
        self.assertTrue(any("for open #10" in ln for ln in lines))
        self.assertTrue(any("not found on repository" in ln for ln in lines))

        # Cover ensure_project_item_ids failure & empty graphql nodes.
        self.assertEqual(ps.extract_graphql_nodes({}), [])
        rt_bad_add, _, _, _ = _make_runtime(
            lambda _c, _a: wr.WorkflowCommandResult(0, '{"data":{"add0":{}}}', "")
        )
        with self.assertRaisesRegex(RuntimeError, "failed to resolve Project #8 item ID"):
            ps.ensure_project_item_ids(
                rt_bad_add,
                [ps.ProjectStatusIssueTarget("I_9", 9, "OPEN", None)],
                project_meta=ps.ResolvedProjectMetadata(
                    number=8,
                    title="DevTools",
                    id="PVT_TEST",
                    field_id="FIELD_TEST",
                    option_ids={"in progress": "OPT_PROG"},
                ),
            )

        # Cover bad origin remote, missing repository, missing issue, invalid issue payload.
        for out_val, expected in (
            ("not-a-remote", "Unable to parse GitHub owner/repo"),
        ):
            rt_o, _, err_o, _ = _make_runtime(
                lambda cmd, _a, _out=out_val: wr.WorkflowCommandResult(
                    0, _out if cmd == "git" else "Token scopes: 'project'", ""
                )
            )
            self.assertEqual(ps.run_project_status_cli(["10", "Todo"], rt_o), 1)
            self.assertIn(expected, err_o[0])

        for bad_gql, expected in (
            ('{"data":{}}', "Failed to resolve repository"),
            ('{"data":{"repository":{}}}', "failed to resolve canonical URL"),
            ('{"data":{"repository":{"issue":{"id":"x"}}}}', "Unexpected GraphQL issue payload"),
        ):
            rt_b, _, err_b, _ = _make_runtime(
                lambda cmd, args, _gql=bad_gql: wr.WorkflowCommandResult(
                    0,
                    "https://github.com/a/b.git"
                    if cmd == "git"
                    else ("Token scopes: 'project'" if args[:2] == ["auth", "status"] else _gql),
                    "",
                )
            )
            self.assertEqual(ps.run_project_status_cli(["10", "Todo"], rt_b), 1)
            self.assertIn(expected, err_b[0])

    def test_no_project_config_skips_project_updates(self) -> None:
        from unittest.mock import patch

        no_proj_cfg = wr.WorkflowConfig(project=wr.WorkflowProjectConfig(enabled=False))
        with patch.object(wr, "load_workflow_config", return_value=no_proj_cfg):
            dry_lines = ps.format_dry_run_lines(12, "In Progress", False)
            self.assertTrue(
                any("disabled in workflow.config.json" in ln for ln in dry_lines)
            )
            rt, _, _, _ = _make_runtime(
                lambda _c, _a: wr.WorkflowCommandResult(0, '{"data":{}}', "")
            )
            snap = ps.ProjectStatusSnapshot(
                has_project_scope=False,
                planning_statuses=[{"id": "S_PROG", "name": "In progress"}],
                issue=ps.ProjectStatusIssueTarget("I_12", 12, "OPEN", None),
                parent=None,
            )
            lines = ps.update_project_status(
                rt,
                issue_number=12,
                status="In Progress",
                with_parent=False,
                dry_run=False,
                prefetched=snap,
            )
            self.assertTrue(
                any("disabled in workflow.config.json" in ln for ln in lines)
            )
            self.assertTrue(any("Updated #12 native status -> In progress" in ln for ln in lines))

    def test_missing_metadata_option_and_forbidden_fallback(self) -> None:
        self.assertTrue(ps.is_graphql_scope_error("FORBIDDEN"))
        self.assertTrue(ps.is_graphql_scope_error("Could not resolve to a ProjectV2"))
        self.assertIsNone(ps.parse_project_metadata({}))
        self.assertIsNone(ps.parse_project_metadata({"projectsV2": {"nodes": [{"id": "P"}]}}))
        self.assertIsNone(
            ps.parse_project_metadata(
                {"projectsV2": {"nodes": [{"id": "P", "number": 1, "title": "A", "closed": False, "field": {"id": "F", "options": "bad"}}]}}
            )
        )
        self.assertIsNone(
            ps.parse_project_metadata(
                {"projectsV2": {"nodes": [{"id": "P", "number": 1, "title": "A", "closed": False, "field": {"id": "F", "options": []}}]}}
            )
        )

        two_projects = {
            "projectsV2": {
                "nodes": [
                    {
                        "id": "P1",
                        "number": 1,
                        "title": "Alpha",
                        "closed": False,
                        "field": {"id": "F1", "options": [{"id": "O1", "name": "Todo"}]},
                    },
                    {
                        "id": "P2",
                        "number": 2,
                        "title": "Beta",
                        "closed": False,
                        "field": {"id": "F2", "options": [{"id": "O2", "name": "Todo"}]},
                    },
                    {
                        "id": "P3",
                        "number": 3,
                        "title": "ClosedBoard",
                        "closed": True,
                        "field": {"id": "F3", "options": [{"id": "O3", "name": "Todo"}]},
                    },
                ]
            }
        }
        # Ambiguous when 2 open projects exist and no title is specified.
        self.assertIsNone(ps.parse_project_metadata(two_projects))
        # Disambiguates when preferred_title matches.
        matched = ps.parse_project_metadata(two_projects, preferred_title="beta")
        self.assertIsNotNone(matched)
        assert matched is not None
        self.assertEqual(matched.number, 2)
        self.assertEqual(matched.title, "Beta")
        # Returns None when preferred_title does not match.
        self.assertIsNone(ps.parse_project_metadata(two_projects, preferred_title="gamma"))

        proj_cfg = wr.WorkflowProjectConfig(enabled=True)
        rt, _, _, _ = _make_runtime(
            lambda _c, _a: wr.WorkflowCommandResult(0, '{"data":{}}', "")
        )
        snap_no_meta = ps.ProjectStatusSnapshot(
            has_project_scope=True,
            planning_statuses=[{"id": "S_PROG", "name": "In progress"}],
            issue=ps.ProjectStatusIssueTarget("I_12", 12, "OPEN", None),
            parent=None,
            project_meta=None,
        )
        lines_meta = ps.update_project_status(
            rt,
            issue_number=12,
            status="In Progress",
            with_parent=False,
            dry_run=False,
            prefetched=snap_no_meta,
            project_config=proj_cfg,
        )
        self.assertTrue(any("no unique linked open Project" in ln for ln in lines_meta))

        snap_missing_opt = ps.ProjectStatusSnapshot(
            has_project_scope=True,
            planning_statuses=[{"id": "S_PROG", "name": "In progress"}],
            issue=ps.ProjectStatusIssueTarget("I_12", 12, "OPEN", "PI_12"),
            parent=None,
            project_meta=ps.ResolvedProjectMetadata(
                number=8, title="DevTools", id="PVT", field_id="F", option_ids={"todo": "O1"}
            ),
        )
        lines_opt = ps.update_project_status(
            rt,
            issue_number=12,
            status="In Progress",
            with_parent=False,
            dry_run=False,
            prefetched=snap_missing_opt,
            project_config=proj_cfg,
        )
        self.assertTrue(any('status "In Progress" not found on project' in ln for ln in lines_opt))

        rt_forb, _, _, _ = _make_runtime(
            lambda _c, args: wr.WorkflowCommandResult(
                1 if any("addProjectV2ItemById" in a for a in args) else 0,
                '{"data":{}}',
                "FORBIDDEN: no write access" if any("addProjectV2ItemById" in a for a in args) else "",
            )
        )
        snap_forb = ps.ProjectStatusSnapshot(
            has_project_scope=True,
            planning_statuses=[{"id": "S_PROG", "name": "In progress"}],
            issue=ps.ProjectStatusIssueTarget("I_12", 12, "OPEN", None),
            parent=None,
            project_meta=ps.ResolvedProjectMetadata(
                number=8, title="DevTools", id="PVT", field_id="F", option_ids={"in progress": "OPT_PROG"}
            ),
        )
        lines_forb = ps.update_project_status(
            rt_forb,
            issue_number=12,
            status="In Progress",
            with_parent=False,
            dry_run=False,
            prefetched=snap_forb,
            project_config=proj_cfg,
        )
        self.assertTrue(any("insufficient access to modify project board" in ln for ln in lines_forb))
        self.assertTrue(any("Updated #12 native status -> In progress" in ln for ln in lines_forb))

    def test_projects_v2_pagination_and_global_id_matching(self) -> None:
        # Query must request pageInfo on projectsV2 and global id on projectItems.
        query = ps.build_project_issue_query(include_project_items=True, include_parent=True)
        self.assertIn("pageInfo { hasNextPage endCursor }", query)
        self.assertIn("project { id }", query)

        # Cross-owner number collision: project number matches, global id does not.
        collision_node = {
            "projectItems": {
                "nodes": [
                    {"id": "PI_WRONG", "project": {"id": "PVT_OTHER", "number": 8}},
                    {"id": "PI_RIGHT", "project": {"id": "PVT_TARGET", "number": 8}},
                ]
            }
        }
        self.assertEqual(
            ps.extract_project_item_id(collision_node, project_id="PVT_TARGET"),
            "PI_RIGHT",
        )
        self.assertIsNone(
            ps.extract_project_item_id(
                {"projectItems": {"nodes": [{"id": "PI_WRONG", "project": {"id": "PVT_OTHER", "number": 8}}]}},
                project_id="PVT_TARGET",
            )
        )
        self.assertIsNone(ps.extract_project_item_id(collision_node, project_id=None))

        # Pagination merges page 2 for preferred_title lookup and detects page-2 ambiguity in auto-discovery.
        def make_page_node(pid: str, number: int, title: str, *, closed: bool = False) -> dict[str, object]:
            return {
                "id": pid,
                "number": number,
                "title": title,
                "closed": closed,
                "field": {"id": f"F_{pid}", "options": [{"id": f"O_{pid}", "name": "In Progress"}]},
            }

        page1 = json.dumps(
            {
                "data": {
                    "repository": {
                        "planningStatuses": {"nodes": []},
                        "projectsV2": {
                            "pageInfo": {"hasNextPage": True, "endCursor": "cur1"},
                            "nodes": [make_page_node("PVT_1", 1, "Alpha")],
                        },
                        "issue": {
                            "id": "I_10",
                            "number": 10,
                            "state": "OPEN",
                            "projectItems": {"nodes": [{"id": "PI_10", "project": {"id": "PVT_2"}}]},
                        },
                    }
                }
            }
        )
        page2 = json.dumps(
            {
                "data": {
                    "repository": {
                        "projectsV2": {
                            "pageInfo": {"hasNextPage": False, "endCursor": None},
                            "nodes": [make_page_node("PVT_2", 2, "Beta")],
                        }
                    }
                }
            }
        )

        def paginated_handler(cmd: str, args: list[str]) -> wr.WorkflowCommandResult:
            if cmd == "git":
                return wr.WorkflowCommandResult(0, "https://github.com/o/r.git\n", "")
            if cmd == "gh" and args[:2] == ["auth", "status"]:
                return wr.WorkflowCommandResult(0, "Token scopes: 'repo', 'project'", "")
            if any("after=cur1" in a for a in args):
                return wr.WorkflowCommandResult(0, page2, "")
            return wr.WorkflowCommandResult(0, page1, "")

        rt_pg, _, _, _ = _make_runtime(paginated_handler)
        # Auto-discovery must treat 1 valid candidate on page 1 + 1 on page 2 as ambiguous (None).
        snap_auto = ps.fetch_project_status_snapshot(
            rt_pg,
            issue_number=10,
            with_parent=False,
            project_config=wr.WorkflowProjectConfig(enabled=True, title=None),
        )
        self.assertIsNone(snap_auto.project_meta)
        self.assertIsNone(snap_auto.issue.project_item_id)

        # Configured preferred_title finds page-2 project and matches item ID by global project id.
        snap_named = ps.fetch_project_status_snapshot(
            rt_pg,
            issue_number=10,
            with_parent=False,
            project_config=wr.WorkflowProjectConfig(enabled=True, title="Beta"),
        )
        self.assertIsNotNone(snap_named.project_meta)
        assert snap_named.project_meta is not None
        self.assertEqual(snap_named.project_meta.id, "PVT_2")
        self.assertEqual(snap_named.issue.project_item_id, "PI_10")

        # Repeated endCursor terminates pagination safely without looping forever.
        loop_page = json.dumps(
            {
                "data": {
                    "repository": {
                        "projectsV2": {
                            "pageInfo": {"hasNextPage": True, "endCursor": "cur1"},
                            "nodes": [make_page_node("PVT_LOOP", 3, "Loop")],
                        }
                    }
                }
            }
        )
        loop_calls = {"n": 0}

        def loop_handler(_cmd: str, _args: list[str]) -> wr.WorkflowCommandResult:
            loop_calls["n"] += 1
            return wr.WorkflowCommandResult(0, loop_page, "")

        rt_loop, _, _, _ = _make_runtime(loop_handler)
        merged = ps.paginate_projects_v2(
            rt_loop,
            {
                "projectsV2": {
                    "pageInfo": {"hasNextPage": True, "endCursor": "cur1"},
                    "nodes": [make_page_node("PVT_1", 1, "Alpha")],
                }
            },
            owner="o",
            name="r",
        )
        self.assertEqual(loop_calls["n"], 1)
        self.assertEqual(len(merged["projectsV2"]["nodes"]), 2)
        self.assertEqual(
            merged["projectsV2"]["pageInfo"],
            {"hasNextPage": False, "endCursor": None},
        )
        # Re-entering paginate_projects_v2 on the merged result is idempotent (0 extra calls).
        merged_again = ps.paginate_projects_v2(rt_loop, merged, owner="o", name="r")
        self.assertEqual(loop_calls["n"], 1)
        self.assertEqual(len(merged_again["projectsV2"]["nodes"]), 2)


if __name__ == "__main__":
    unittest.main()
