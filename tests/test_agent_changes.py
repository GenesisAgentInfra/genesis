"""The agent engine must expose source edits before an agent assesses their meaning."""

import pytest
from genesis_ci.agent_map.session import prepare
from genesis_ci.agent_map.workspace import Workspace
from genesis_contracts.agent_tasks import AgentPlan
from genesis_contracts.evidence_bundle import EvidenceBundle, validate_evidence_bundle
from test_git_snapshot import commit, git, write
from test_map_cli import run


@pytest.mark.parametrize(
    "path,before,after",
    [
        ("app.ts", 'const greeting = "hello world";', 'const greeting = "hello  world";'),
        ("app.ts", 'const greeting = "hello world";', 'const greeting = "hello\tworld";'),
        ("app.ts", "const message = `hello\nworld`;", "const message = `hello\n\nworld`;"),
        ("app.ts", "const message = `hello\nworld`;", "const message = `hello\n  world`;"),
        ("app.py", 'text = """hello\nworld"""', 'text = """hello\n  world"""'),
        ("app.py", "if flag:\n    run()\nfinish()", "if flag:\n    run()\n    finish()"),
        ("app.ts", "const value = 1;", "const value  =  1;"),
    ],
)
def test_whitespace_edits_remain_pending_with_exact_evidence(source_repo, path, before, after):
    write(source_repo, path, before + "\n")
    commit(source_repo)
    write(source_repo, path, after + "\n")
    result = prepare(source_repo, base="HEAD")
    assert result["changes"] == result["changes_waiting"] == 1
    assert result["change_status"] == "partial"
    workspace = Workspace(source_repo, result["session_id"])
    change = workspace.change_summary()["changes"][0]
    for name, text in (("before", before), ("after", after)):
        if name not in change:  # An inserted blank line has only an after side.
            continue
        part = change[name]
        expected = "\n".join(text.split("\n")[part["start_line"] - 1 : part["end_line"]])
        ref = workspace.evidence(part["evidence_id"])
        assert workspace.source.slice(ref.side, ref.path, ref.range) == expected
    assert workspace.context("task_change")["changes"] == [change]


def test_unchanged_source_has_no_changes(source_repo):
    write(source_repo, "app.ts", 'const text = "hello  world";\n')
    commit(source_repo)
    result = prepare(source_repo, base="HEAD")
    assert result["changes"] == result["changes_waiting"] == 0
    assert result["change_status"] == "complete"


@pytest.mark.parametrize(
    "old,new,kind",
    [
        ("fee.ts", "pricing.ts", "source_renamed"),
        ("fee.ts", "billing/fee.ts", "source_renamed"),
        ("tests/fee.test.ts", "tests/pricing.test.ts", "test_renamed"),
        ("fee.ts", "tests/fee.ts", "source_renamed"),
        ("tests/fee.ts", "fee.ts", "source_renamed"),
    ],
)
def test_rename_keeps_both_paths_and_requires_assessment(source_repo, old, new, kind):
    text = "export const fee = 10;\n"
    write(source_repo, old, text)
    write(source_repo, "main.ts", 'import { fee } from "./fee";\nconsole.log(fee);\n')
    commit(source_repo)
    (source_repo / new).parent.mkdir(parents=True, exist_ok=True)
    git(source_repo, "mv", old, new)
    result = prepare(source_repo, base="HEAD")
    assert result["changes"] == result["changes_waiting"] == 1
    assert result["change_status"] == "partial"
    workspace = Workspace(source_repo, result["session_id"])
    change = workspace.change_summary()["changes"][0]
    assert change["kind"] == kind
    assert change["before"]["path"] == old
    assert change["after"]["path"] == new
    assert change["detail"] == f"File renamed from {old} to {new}."
    for name, side, path in (("before", "base", old), ("after", "head", new)):
        ref = workspace.evidence(change[name]["evidence_id"])
        assert (ref.side, ref.path) == (side, path)
        assert workspace.source.slice(ref.side, ref.path, ref.range) == text.rstrip("\n")
    assert workspace.context("task_change")["changes"] == [change]
    assessment = {"change_id": change["change_id"], "summary": "The module has a new path."}
    if kind == "source_renamed":
        missing = workspace.submit("task_change", {"changes": [assessment]})
        assert missing["status"] == "rejected"
        assessment.update(verdict="unknown", note="References to the old path need review.")
    else:
        invalid = workspace.submit(
            "task_change",
            {
                "changes": [
                    {
                        **assessment,
                        "verdict": "unknown",
                        "note": "This is a test file.",
                    }
                ]
            },
        )
        assert invalid["status"] == "rejected"
    accepted = workspace.submit("task_change", {"changes": [assessment]})
    assert accepted["status"] == "accepted" and accepted["changes_waiting"] == 0
    report = workspace._stored_report()
    assert report.analysis_status == "complete"
    bundle = EvidenceBundle.model_validate_json(
        (workspace.root / "evidence-bundle.json").read_text()
    )
    validate_evidence_bundle(bundle, report.evidence)
    repeated = prepare(source_repo, base="HEAD")
    assert repeated["session_id"] == result["session_id"]
    assert repeated["changes_waiting"] == 0
    rendered = run("render", "--repo", str(source_repo), "--session", result["session_id"])
    assert rendered.exit_code == 0, rendered.output
    summary = (source_repo / ".genesis/out/latest/summary.md").read_text()
    assert f"File renamed from {old} to {new}." in summary


def test_rename_is_placed_on_steps_citing_the_new_path(source_repo):
    text = "export const fee = 10;"
    write(source_repo, "fee.ts", text + "\n")
    commit(source_repo)
    git(source_repo, "mv", "fee.ts", "pricing.ts")
    result = prepare(source_repo, base="HEAD")
    workspace = Workspace(source_repo, result["session_id"])
    cite = {"path": "pricing.ts", "start_line": 1, "end_line": 1, "quote": text}
    workspace.save_plan(
        AgentPlan.model_validate(
            {
                "flows": [
                    {
                        "key": "fee",
                        "name": "Read the fee",
                        "entries": [
                            {
                                "name": "fee",
                                "kind": "public_api",
                                "evidence": [cite],
                            }
                        ],
                    }
                ]
            }
        )
    )
    workspace = Workspace(source_repo, result["session_id"])
    task = workspace.status()["next_task"]
    accepted = workspace.submit(
        task,
        {
            "name": "Read the fee",
            "steps": [
                {"key": "start", "name": "Read the fee", "kind": "trigger", "evidence": [cite]}
            ],
            "edges": [],
        },
    )
    assert accepted["status"] == "accepted", accepted
    change = workspace.change_summary()["changes"][0]
    assert change["placement"]["status"] == "projected"


def test_empty_rename_is_explicitly_unanalyzed_instead_of_disappearing(source_repo):
    write(source_repo, "empty.ts", "")
    commit(source_repo)
    git(source_repo, "mv", "empty.ts", "renamed.ts")
    result = prepare(source_repo, base="HEAD")
    assert result["changed_files_not_analyzed"] == 1
    assert result["change_status"] == "partial"
    workspace = Workspace(source_repo, result["session_id"])
    item = workspace.change_summary()["unanalyzed_changes"][0]
    assert item["path"] == "renamed.ts" and item["change"] == "renamed"
    assert "empty.ts" in item["reason"]
    rendered = run("render", "--repo", str(source_repo), "--session", result["session_id"])
    assert rendered.exit_code == 2, rendered.output


def test_edited_or_ambiguous_moves_stay_added_and_removed(source_repo):
    write(source_repo, "first.ts", "export const fee = 10;\n")
    write(source_repo, "second.ts", "export const fee = 10;\n")
    write(source_repo, "third.ts", "export const tax = 3;\n")
    commit(source_repo)
    git(source_repo, "mv", "first.ts", "new_first.ts")
    git(source_repo, "mv", "second.ts", "new_second.ts")
    git(source_repo, "mv", "third.ts", "new_third.ts")
    write(source_repo, "new_third.ts", "export const tax = 4;\n")
    result = prepare(source_repo, base="HEAD")
    workspace = Workspace(source_repo, result["session_id"])
    kinds = [item["kind"] for item in workspace.change_summary()["changes"]]
    assert sorted(kinds) == ["source_added"] * 3 + ["source_removed"] * 3
