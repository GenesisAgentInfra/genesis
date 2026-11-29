"""Exercise installation and the actual CLI runner without model/network access."""

import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest
import yaml
from genesis_ci import agent_setup
from genesis_ci.agent_setup import Agent, Scope, install_skills, skill_destinations
from genesis_ci.cli import app
from test_git_snapshot import commit, git, write
from typer.testing import CliRunner


@pytest.fixture
def user_home(tmp_path, monkeypatch):
    root = tmp_path / "home"
    root.mkdir()
    monkeypatch.setattr(Path, "home", lambda: root)
    return root


def test_user_install_registers_both_agents_and_is_idempotent(user_home):
    result = CliRunner().invoke(app, ["agent", "install", "--agent", "both"])
    assert result.exit_code == 0, result.output
    expected = [user_home / name / "skills/genesis" for name in (".agents", ".claude")]
    for directory in expected:
        frontmatter = (directory / "SKILL.md").read_text().split("---", 2)[1]
        metadata = yaml.safe_load(frontmatter)
        assert metadata["name"] == directory.name
        assert metadata["description"]
        runtime = json.loads((directory / "runtime.json").read_text())
        assert runtime == {"format_version": 1, "python": str(Path(sys.executable).absolute())}
        ui = yaml.safe_load((directory / "agents/openai.yaml").read_text())
        assert ui["policy"]["allow_implicit_invocation"] is True
        assert "$genesis " in ui["interface"]["default_prompt"]
    before = {str(p): p.stat().st_mtime_ns for d in expected for p in d.rglob("*")}
    again = CliRunner().invoke(app, ["agent", "install", "--agent", "both"])
    assert again.exit_code == 0 and again.output.count("Already current:") == 2
    assert before == {str(p): p.stat().st_mtime_ns for d in expected for p in d.rglob("*")}
    status = CliRunner().invoke(app, ["agent", "status"])
    assert status.exit_code == 0 and status.output.count("installed (current)") == 2
    assert not (user_home / ".config").exists()


def test_dry_run_and_status_do_not_write(user_home):
    result = CliRunner().invoke(app, ["agent", "install", "--agent", "both", "--dry-run"])
    assert result.exit_code == 0 and "Would install" in result.output
    assert "Dry run: nothing was written." in result.output
    assert "restart it" not in result.output
    status = CliRunner().invoke(app, ["agent", "status"])
    assert status.exit_code == 0 and status.output.count("not installed") == 2
    assert list(user_home.iterdir()) == []


def test_project_install_leaves_instructions_and_settings_intact(source_repo, user_home):
    instructions = {
        "AGENTS.md": "Existing rules\n",
        "CLAUDE.md": "Existing policy\n",
        ".claude/settings.json": '{"permissions": {}}\n',
    }
    for path, content in instructions.items():
        write(source_repo, path, content)
    result = CliRunner().invoke(
        app,
        ["agent", "install", "--agent", "both", "--scope", "project", "--repo", str(source_repo)],
    )
    assert result.exit_code == 0, result.output
    for path, content in instructions.items():
        assert (source_repo / path).read_text() == content
    assert list(user_home.iterdir()) == []
    # Machine-specific Python paths cannot accidentally enter an ordinary git add.
    assert b"runtime.json" not in git(source_repo, "status", "--short", "--untracked-files=all")


@pytest.mark.parametrize(
    "flags",
    [
        [],
        ["--agent", "other"],
        ["--agent", "codex", "--scope", "project"],
        ["--agent", "codex", "--repo", "."],
    ],
)
def test_invalid_install_selection_makes_no_changes(user_home, flags):
    result = CliRunner().invoke(app, ["agent", "install", *flags])
    assert result.exit_code != 0
    assert list(user_home.iterdir()) == []


def test_project_scope_requires_an_existing_git_root(tmp_path):
    with pytest.raises(ValueError, match="Git root"):
        skill_destinations(Agent.codex, Scope.project, tmp_path)


def test_project_scope_accepts_linked_worktree(source_repo, tmp_path):
    write(source_repo, "app.py", "value = 1\n")
    commit(source_repo)
    worktree = tmp_path / "linked-worktree"
    git(source_repo, "worktree", "add", "--detach", str(worktree))
    assert (worktree / ".git").is_file()
    [(destination, action)] = install_skills(Agent.codex, Scope.project, worktree)
    assert action == "install" and destination.is_relative_to(worktree)


def test_preflight_preserves_existing_skills_and_does_not_partially_install(user_home):
    existing = user_home / ".claude/skills/genesis"
    existing.mkdir(parents=True)
    (existing / "SKILL.md").write_text("My custom skill")
    result = CliRunner().invoke(app, ["agent", "install", "--agent", "both", "--update"])
    assert result.exit_code == 1
    assert (existing / "SKILL.md").read_text() == "My custom skill"
    assert not (user_home / ".agents").exists()


def test_install_replaces_an_untouched_skill_under_its_earlier_name(user_home):
    [(destination, _)] = install_skills(Agent.codex, Scope.user, None)
    legacy = destination.with_name("genesis-review")
    destination.rename(legacy)
    preview = install_skills(Agent.codex, Scope.user, None, dry_run=True)
    assert preview == [(destination, "install"), (legacy, "remove (renamed to genesis)")]
    assert legacy.is_dir() and not destination.exists()
    status = CliRunner().invoke(app, ["agent", "status", "--agent", "codex"])
    assert "not installed" in status.output and "earlier name" in status.output
    result = CliRunner().invoke(app, ["agent", "install", "--agent", "codex"])
    assert result.exit_code == 0, result.output
    assert destination.is_dir() and not legacy.exists()
    assert "Codex: $genesis" in result.output and "Claude Code" not in result.output
    assert f"Installed: {destination}" in result.output
    assert f"Removed (renamed to genesis): {legacy}" in result.output


def test_install_keeps_an_edited_skill_under_its_earlier_name(user_home):
    [(destination, _)] = install_skills(Agent.claude, Scope.user, None)
    legacy = destination.with_name("genesis-review")
    destination.rename(legacy)
    (legacy / "SKILL.md").write_text("My own notes")
    status = CliRunner().invoke(app, ["agent", "status", "--agent", "claude"])
    assert "install keeps it" in status.output and "replaces it" not in status.output
    planned = install_skills(Agent.claude, Scope.user, None)
    assert planned == [(destination, "install"), (legacy, "kept (edited or not ours)")]
    assert (legacy / "SKILL.md").read_text() == "My own notes" and destination.is_dir()
    unrelated = destination.with_name("genesis-review-notes")
    unrelated.mkdir()
    assert install_skills(Agent.claude, Scope.user, None)[0] == (destination, "unchanged")
    assert unrelated.is_dir()


def test_bundled_skill_examples_match_the_contracts_and_the_cli(user_home, source_repo):
    import re

    from genesis_contracts.map_tasks import ChangeSubmission, FlowSubmission, MapPlan

    [(destination, _)] = install_skills(Agent.codex, Scope.user, None)
    text = (destination / "SKILL.md").read_text()
    examples = [json.loads(block) for block in re.findall(r"```json\n(.*?)```", text, re.S)]
    assert [sorted(example)[0] for example in examples] == [
        "domains",
        "edges",
        "changes",
        "risks",
        "changes",
    ]
    MapPlan.model_validate(examples[0])
    FlowSubmission.model_validate(examples[1])
    ChangeSubmission.model_validate(examples[2])
    ChangeSubmission.model_validate(examples[3])
    ChangeSubmission.model_validate(examples[4])
    [architecture] = re.findall(r"genesis map architecture [^\n]+<<'EOF'\n(.*?)\nEOF", text, re.S)
    fixture = Path(__file__).resolve().parents[1] / "fixtures/business-map/head"
    shutil.copytree(fixture, source_repo, dirs_exist_ok=True)
    commit(source_repo)
    runner = CliRunner()
    prep = runner.invoke(app, ["map", "prepare", "--repo", str(source_repo)])
    assert prep.exit_code == 0, prep.output
    session = json.loads(prep.stdout)["session_id"]
    submitted = runner.invoke(
        app,
        ["map", "architecture", "--repo", str(source_repo), "--session", session, "--input", "-"],
        input=architecture,
    )
    assert submitted.exit_code == 0, submitted.output
    assert json.loads(submitted.stdout) == {
        "status": "accepted",
        "subsystems": 2,
        "modules": 3,
        "dependencies": 2,
    }
    commands = set(re.findall(r"genesis map ([a-z]+)", text))

    def help_of(*command):
        # On CI the help is styled, which splits option names with escape codes.
        output = CliRunner().invoke(app, ["map", *command, "--help"]).output
        return re.sub(r"\x1b\[[0-9;]*m", "", output)

    help_text = help_of()
    assert commands == {
        "architecture",
        "prepare",
        "render",
        "status",
        "plan",
        "context",
        "query",
        "read",
        "submit",
        "diff",
        "size",
    }
    assert all(command in help_text for command in commands)
    for flag in set(re.findall(r"(?<![-\w])(--[a-z][a-z-]+)", text)):
        assert any(flag in help_of(command) for command in commands), flag


def test_update_refreshes_only_unmodified_managed_skill(user_home, monkeypatch):
    [(destination, _)] = install_skills(Agent.codex, Scope.user, None)
    original_payload = agent_setup._payload

    def new_payload():
        desired = original_payload()
        # Simulate an upgraded bundle without changing the original on disk.
        desired["SKILL.md"] += b"\nNew release guidance.\n"
        manifest = json.loads(desired[agent_setup.MANIFEST])
        manifest["files"]["SKILL.md"] = hashlib.sha256(desired["SKILL.md"]).hexdigest()
        desired[agent_setup.MANIFEST] = json.dumps(manifest).encode()
        return desired

    monkeypatch.setattr(agent_setup, "_payload", new_payload)
    with pytest.raises(ValueError, match="Another version .* Add --update"):
        install_skills(Agent.codex, Scope.user, None)
    assert install_skills(Agent.codex, Scope.user, None, update=True) == [(destination, "update")]
    assert b"New release guidance" in (destination / "SKILL.md").read_bytes()
    (destination / "SKILL.md").write_text("User edits")
    with pytest.raises(ValueError, match="edited, or was not installed by Genesis.*Move it away"):
        install_skills(Agent.codex, Scope.user, None, update=True)
    assert (destination / "SKILL.md").read_text() == "User edits"
    # Without --update the advice is the same: adding it would not help.
    with pytest.raises(ValueError, match="Move it away"):
        install_skills(Agent.codex, Scope.user, None)


def test_a_skill_genesis_never_installed_is_not_called_edited_by_genesis(user_home):
    own = user_home / ".agents" / "skills" / "genesis"
    own.mkdir(parents=True)
    (own / "SKILL.md").write_text("my own skill")
    with pytest.raises(ValueError, match="edited, or was not installed by Genesis.*Move it away"):
        install_skills(Agent.codex, Scope.user, None, dry_run=True)
    assert (own / "SKILL.md").read_text() == "my own skill"


def test_update_failure_restores_previous_install(user_home, monkeypatch):
    [(destination, _)] = install_skills(Agent.codex, Scope.user, None)
    previous = (destination / "runtime.json").read_bytes()
    monkeypatch.setattr(agent_setup.sys, "executable", "/different/python")
    real_rename = Path.rename

    def fail_replacement(self, target):
        if self.name.startswith(".genesis-skill-") and not self.name.endswith("-previous"):
            raise OSError("Simulated replacement failure")
        return real_rename(self, target)

    monkeypatch.setattr(Path, "rename", fail_replacement)
    with pytest.raises(OSError):
        install_skills(Agent.codex, Scope.user, None, update=True)
    assert (destination / "runtime.json").read_bytes() == previous


def test_symlink_target_is_not_overwritten(user_home, tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    (user_home / ".agents").symlink_to(outside, target_is_directory=True)
    with pytest.raises(ValueError, match="symbolic"):
        install_skills(Agent.codex, Scope.user, None)
    assert list(outside.iterdir()) == []


def test_runner_uses_pinned_environment_not_customer_modules(user_home, source_repo, tmp_path):
    [(directory, _)] = install_skills(Agent.codex, Scope.user, None)
    runner = directory / "scripts/run_genesis.py"
    write(source_repo, "app.py", "def run(): return 1\n")
    base = commit(source_repo)
    write(source_repo, "app.py", "def run(): return 2\n")
    write(source_repo, "genesis_ci.py", "raise RuntimeError('CUSTOMER_CODE_EXECUTED')\n")
    write(source_repo, "sitecustomize.py", "raise RuntimeError('CUSTOMER_CODE_EXECUTED')\n")
    result = subprocess.run(
        [
            sys.executable,
            "-I",
            str(runner),
            "map",
            "prepare",
            "--repo",
            str(source_repo),
            "--base",
            base,
        ],
        cwd=source_repo,
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "CUSTOMER_CODE_EXECUTED" not in result.stdout + result.stderr
    summary = json.loads(result.stdout)
    assert summary["base_revision"] == base
    assert (source_repo / ".genesis" / "sessions" / summary["session_id"]).is_dir()
    invalid = subprocess.run(
        [
            sys.executable,
            "-I",
            str(runner),
            "map",
            "prepare",
            "--repo",
            str(tmp_path / "missing"),
        ],
        cwd=source_repo,
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert invalid.returncode == 1
    # Usage hints name the command the skill documents, not the interpreter's `-c`.
    usage = subprocess.run(
        [sys.executable, "-I", str(runner), "map", "query", "--no-such-option"],
        cwd=source_repo,
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert usage.returncode == 2
    assert "genesis map query" in usage.stderr and "-c " not in usage.stderr


def test_runner_missing_runtime_explains_reinstall(user_home, tmp_path):
    [(directory, _)] = install_skills(Agent.claude, Scope.user, None)
    (directory / "runtime.json").unlink()
    result = subprocess.run(
        [sys.executable, "-I", str(directory / "scripts/run_genesis.py"), "version"],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=10,
    )
    assert result.returncode == 1
    assert "Reinstall" in result.stderr and "Traceback" not in result.stderr


def _point_runtime_at(directory, python):
    (directory / "runtime.json").write_text(
        json.dumps({"format_version": 1, "python": str(python)}), encoding="utf-8"
    )


def _run_runner(directory, cwd):
    return subprocess.run(
        [sys.executable, "-I", str(directory / "scripts/run_genesis.py"), "version"],
        cwd=cwd,
        capture_output=True,
        text=True,
        timeout=60,
    )


def test_runner_explains_a_recorded_python_without_genesis(user_home, tmp_path):
    [(directory, _)] = install_skills(Agent.claude, Scope.user, None)
    venv = tmp_path / "bare"
    subprocess.run([sys.executable, "-m", "venv", "--without-pip", str(venv)], check=True)
    _point_runtime_at(directory, venv / "bin" / "python")
    result = _run_runner(directory, tmp_path)
    assert result.returncode == 1
    assert "environment is unavailable" in result.stderr and "Traceback" not in result.stderr


def test_runner_explains_a_recorded_python_that_cannot_run(user_home, tmp_path):
    [(directory, _)] = install_skills(Agent.claude, Scope.user, None)
    broken = tmp_path / "python"
    broken.write_text("not a program\n")
    broken.chmod(0o644)
    _point_runtime_at(directory, broken)
    result = _run_runner(directory, tmp_path)
    assert result.returncode == 1
    assert "environment is unavailable" in result.stderr and "Traceback" not in result.stderr
