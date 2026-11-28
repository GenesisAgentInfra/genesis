"""Module diagrams use the same frozen evidence on both map engines."""

import json
from pathlib import Path

import pytest
from genesis_ci.cli import app
from genesis_contracts.architecture import Architecture, QuotedLocation
from genesis_contracts.schemas import map_schemas
from jsonschema import Draft202012Validator
from pydantic import ValidationError
from test_git_snapshot import commit, git, write
from test_map_cli import prepared, run
from test_view import embedded
from typer.testing import CliRunner


def diagram(path="addresses.py"):
    def cite(line, quote):
        return {"path": path, "start_line": line, "end_line": line, "quote": quote}

    return {
        "modules": [
            {
                "id": "mail",
                "name": "Mail delivery",
                "responsibility": "Route messages to an address.",
                "interface": "Accepts an address and a message.",
                "implementation": "Looks up the delivery address before sending.",
                "evidence": [cite(2, "delivery_address(address)")],
            },
            {
                "id": "directory",
                "name": "Address directory",
                "responsibility": "Resolve a delivery address.",
                "interface": "Takes a recipient address and returns a destination.",
                "implementation": "Trims and lowercases the recipient address.",
                "evidence": [cite(4, "address.strip().lower()")],
            },
        ],
        "dependencies": [
            {
                "source": "mail",
                "target": "directory",
                "label": "Looks up a delivery address",
                "evidence": [cite(2, "delivery_address(address)")],
            }
        ],
    }


def submit(repo, session, data):
    return CliRunner().invoke(
        app,
        ["map", "architecture", "--repo", str(repo), "--session", session, "--input", "-"],
        input=json.dumps(data),
    )


@pytest.mark.parametrize("engine", ["python", "agent"])
def test_architecture_uses_frozen_evidence_and_survives_an_unsuccessful_replacement(
    source_repo, engine
):
    if engine == "python":
        path = "addresses.py"
        source = "def deliver(address):\n    return delivery_address(address)\ndef delivery_address(address):\n    return address.strip().lower()\n"
    else:
        path = "addresses.ts"
        source = "export function deliver(address: string) {\n    return delivery_address(address); }\nfunction delivery_address(address: string) {\n    return address.trim().toLowerCase(); }\n"
    data = diagram(path)
    if engine == "agent":
        data["modules"][1]["evidence"][0]["quote"] = "address.trim().toLowerCase()"
    Draft202012Validator(map_schemas()["architecture-submission.schema.json"]).validate(data)
    write(source_repo, path, source)
    sha = commit(source_repo)
    git(source_repo, "remote", "add", "origin", "git@github.com:org/project.git")
    git(source_repo, "update-ref", "refs/remotes/origin/main", sha)
    session = prepared(source_repo, "--engine", engine, "--head", "HEAD")["session_id"]
    options = ("--repo", str(source_repo), "--session", session)
    initial = json.loads(run("render", *options).stdout)
    assert "architecture" not in embedded(Path(initial["view"]).read_text())
    write(source_repo, path, "the source changed after capture\n")
    result = submit(source_repo, session, data)
    assert result.exit_code == 0, result.output
    assert json.loads(result.stdout) == {"status": "accepted", "modules": 2, "dependencies": 1}

    resumed = prepared(source_repo, "--engine", engine, "--head", "HEAD")
    assert resumed["resumed"] and resumed["session_id"] == session
    assert json.loads(run("status", *options).stdout)["architecture"] == {
        "modules": 2,
        "dependencies": 1,
    }

    original_quote = data["modules"][1]["evidence"][0]["quote"]
    data["modules"][0]["evidence"][0]["path"] = "missing.py"
    data["modules"][1]["evidence"][0].update(start_line=12, end_line=12)
    data["dependencies"][0]["evidence"][0]["quote"] = "missing right here"
    refused = submit(source_repo, session, data)
    assert refused.exit_code == 1
    assert {item["code"] for item in json.loads(refused.stdout)["error"]["errors"]} == {
        "file_not_in_snapshot",
        "range_out_of_bounds",
        "quote_not_found",
    }

    for flags in ((), ("--share",)):
        result = run("render", *options, *flags)
        assert result.exit_code in (0, 2), result.output
        paths = json.loads(result.stdout)
        payload = embedded(Path(paths["view"]).read_text())
        diagram_text = Path(paths["architecture"]).read_text()
        assert json.loads(diagram_text) == payload["architecture"]
        Draft202012Validator(map_schemas()["architecture.schema.json"]).validate(
            payload["architecture"]
        )
        assert original_quote not in diagram_text and '"quote"' not in diagram_text
        cite = payload["architecture"]["modules"][1]["evidence"][0]
        assert cite["path"] == path and cite["start_line"] == cite["end_line"] == 4
        ref = cite["evidence_id"]
        assert payload["source_links"][ref] == {
            "url": f"https://github.com/org/project/blob/{sha}/{path}#L4",
            "exact": True,
        }
        if flags:
            assert payload["excerpts"] == {}
        else:
            assert original_quote in payload["excerpts"][ref]
            read = run("read", *options, "--evidence", ref)
            assert read.exit_code == 0
            assert json.loads(read.stdout)["text"] == payload["excerpts"][ref]


@pytest.mark.parametrize(
    "modify",
    [
        lambda d: d.update(modules=[]),
        lambda d: d["modules"][1].update(id="mail"),
        lambda d: d["modules"][0].update(interface="  "),
        lambda d: d["modules"][0].update(implementation=""),
        lambda d: d["dependencies"][0].update(target="unknown"),
        lambda d: d["dependencies"][0].update(target="mail"),
        lambda d: d["dependencies"].append(d["dependencies"][0]),
        lambda d: d["dependencies"][0].update(evidence=[]),
        lambda d: d["modules"][0]["evidence"][0].pop("quote"),
        lambda d: d["modules"][0]["evidence"][0].update(quote=" "),
        lambda d: d["modules"][0]["evidence"][0].update(path="../elsewhere"),
        lambda d: d["modules"][0]["evidence"][0].update(end_line=1),
    ],
)
def test_rejects_invalid_module_graph(modify):
    data = diagram()
    modify(data)
    with pytest.raises(ValidationError):
        Architecture[QuotedLocation].model_validate(data)


def test_one_module_can_stand_alone_and_real_cycles_can_be_described():
    data = diagram()
    Architecture[QuotedLocation].model_validate({"modules": data["modules"][:1]})
    data["dependencies"].append(
        {**data["dependencies"][0], "source": "directory", "target": "mail"}
    )
    assert len(Architecture[QuotedLocation].model_validate(data).dependencies) == 2
