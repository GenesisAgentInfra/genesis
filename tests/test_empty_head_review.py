"""A deletion-only review can have no remaining source or business flows."""

import json

import pytest
from genesis_contracts.business_map import BusinessMap
from genesis_contracts.change_report import ChangeReport
from genesis_contracts.evidence_bundle import EvidenceBundle, validate_evidence_bundle
from test_git_snapshot import commit, git, write
from test_map_cli import prepared, run


@pytest.mark.parametrize(
    "path,text,engine,expected",
    [
        ("app.py", "def run():\n    return 1\n", "auto", "python"),
        ("app.py", "def run():\n    return 1\n", "python", "python"),
        ("app.py", "def run():\n    return 1\n", "agent", "agent"),
        ("app.ts", "export const value = 1;\n", "auto", "agent"),
        ("app.ts", "export const value = 1;\n", "agent", "agent"),
    ],
)
@pytest.mark.parametrize("committed", [False, True])
def test_last_source_deletion_can_be_assessed_and_rendered(
    source_repo, path, text, engine, expected, committed
):
    write(source_repo, path, text)
    base = commit(source_repo)
    git(source_repo, "rm", path)
    flags = ("--head", commit(source_repo)) if committed else ()
    result = prepared(source_repo, "--base", base, "--engine", engine, *flags)
    assert result["engine"] == expected and result["changes"] > 0
    assert result.get("files", result.get("files_analyzed")) == 0
    session = result["session_id"]
    args = ("--repo", str(source_repo), "--session", session)
    context = run("context", *args, "--task", "task_change")
    assert context.exit_code == 0, context.output
    diff = run("diff", *args)
    assert diff.exit_code == 0, diff.output
    changes = json.loads(diff.stdout)["changes"]
    assert changes and all(item["kind"].endswith("removed") for item in changes)
    submission = {
        "changes": [
            {
                "change_id": item["change_id"],
                "summary": "The application entry is removed.",
                "verdict": "unknown",
                "note": "No surviving tests establish the effect of this removal.",
            }
            for item in changes
        ]
    }
    input_path = source_repo.parent / "assessment.json"
    input_path.write_text(json.dumps(submission))
    submit = run("submit", *args, "--task", "task_change", "--input", str(input_path))
    assert submit.exit_code == 0, submit.output
    assert json.loads(submit.stdout)["status"] == "accepted"
    # Reading and rendering still work if the live tree is changed after prepare.
    write(source_repo, path, "replacement after capture\n")
    rendered = run("render", *args)
    assert rendered.exit_code == 0, rendered.output
    out = source_repo / ".genesis/out/latest"
    head = BusinessMap.model_validate_json((out / "business-map.json").read_text())
    assert head.source.files == {} and head.flows == ()
    assert head.source.worktree_dirty is (not committed)
    report = ChangeReport.model_validate_json((out / "change-report.json").read_text())
    assert report.analysis_status == "complete"
    assert all(item.before is not None and item.after is None for item in report.changes)
    assert {ref.path for ref in report.evidence} == {path}
    assert all(ref.side == "base" for ref in report.evidence)
    root = source_repo / ".genesis/sessions" / session
    bundle = EvidenceBundle.model_validate_json((root / "evidence-bundle.json").read_text())
    validate_evidence_bundle(bundle, report.evidence)
    assert any("return 1" in item.text or "value = 1" in item.text for item in bundle.excerpts)
    assert run("render", *args, "--share").exit_code == 0


@pytest.mark.parametrize("engine", ["auto", "python", "agent"])
def test_empty_head_still_cannot_be_mapped_without_a_base(source_repo, engine):
    write(source_repo, "app.py", "def run():\n    return 1\n")
    commit(source_repo)
    git(source_repo, "rm", "app.py")
    result = run("prepare", "--repo", str(source_repo), "--engine", engine)
    assert result.exit_code == 1
    assert json.loads(result.stdout)["error"]["code"] == "unsupported_repository"


@pytest.mark.parametrize("engine", ["auto", "python", "agent"])
def test_no_source_on_either_side_still_fails(source_repo, engine):
    write(source_repo, "README.md", "A project without source.\n")
    base = commit(source_repo)
    result = run("prepare", "--repo", str(source_repo), "--base", base, "--engine", engine)
    assert result.exit_code == 1
    assert json.loads(result.stdout)["error"]["code"] == "unsupported_repository"


def test_deleting_configuration_does_not_supply_base_source(source_repo):
    write(source_repo, "pyproject.toml", '[project]\nname = "example"\n')
    base = commit(source_repo)
    git(source_repo, "rm", "pyproject.toml")
    result = run("prepare", "--repo", str(source_repo), "--base", base)
    assert result.exit_code == 1
    assert json.loads(result.stdout)["error"]["code"] == "unsupported_repository"


def test_base_python_does_not_hide_a_typescript_head(source_repo):
    write(source_repo, "app.py", "def run():\n    return 1\n")
    base = commit(source_repo)
    git(source_repo, "rm", "app.py")
    write(source_repo, "app.ts", "export const value = 1;\n")
    git(source_repo, "add", "app.ts")
    result = prepared(source_repo, "--base", base)
    assert result["engine"] == "agent" and result["changes"] == 2


@pytest.mark.parametrize("cause", ["syntax", "binary", "size", "excluded"])
def test_unread_head_is_not_treated_as_deleted(source_repo, cause):
    write(source_repo, "app.py", "def run():\n    return 1\n")
    base = commit(source_repo)
    flags = ()
    if cause == "syntax":
        write(source_repo, "app.py", "def run(:\n")
    elif cause == "binary":
        write(source_repo, "app.py", b"\x00binary")
    elif cause == "size":
        write(source_repo, "app.py", "#" * (1024 * 1024 + 1))
    else:
        flags = ("--exclude", "app.py")
    result = run(
        "prepare", "--repo", str(source_repo), "--base", base, "--engine", "python", *flags
    )
    assert result.exit_code == 1
    assert json.loads(result.stdout)["error"]["code"] == "unsupported_repository"
    if cause != "syntax":
        result = run(
            "prepare", "--repo", str(source_repo), "--base", base, "--engine", "agent", *flags
        )
        assert result.exit_code == 1
