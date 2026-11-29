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


PYTHON_ADDRESSES = """def deliver(address):
    return delivery_address(address)
def delivery_address(address):
    return address.strip().lower()
"""


def diagram(path="addresses.py"):
    def cite(line, quote):
        return {"path": path, "start_line": line, "end_line": line, "quote": quote}

    return {
        "system": {"name": "Mail routing"},
        "subsystems": [
            {"id": "delivery", "name": "Delivery"},
            {"id": "contacts", "name": "Contacts"},
        ],
        "modules": [
            {
                "id": "mail",
                "name": "Mail delivery",
                "subsystem": "delivery",
                "responsibility": "Look up the destination for delivery.",
                "input": "A recipient address.",
                "outcome": "Returns the destination supplied by the directory.",
                "evidence": [cite(2, "delivery_address(address)")],
            },
            {
                "id": "directory",
                "name": "Address directory",
                "subsystem": "contacts",
                "responsibility": "Normalize a delivery address.",
                "input": "The recipient address as supplied.",
                "outcome": "Returns the address trimmed and lowercased.",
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
        source = PYTHON_ADDRESSES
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
    assert json.loads(result.stdout) == {
        "status": "accepted",
        "subsystems": 2,
        "modules": 2,
        "dependencies": 1,
    }

    resumed = prepared(source_repo, "--engine", engine, "--head", "HEAD")
    assert resumed["resumed"] and resumed["session_id"] == session
    assert json.loads(run("status", *options).stdout)["architecture"] == {
        "subsystems": 2,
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
        assert payload["architecture"]["system"] == data["system"]
        assert payload["architecture"]["subsystems"] == data["subsystems"]
        assert payload["architecture"]["modules"][0]["outcome"] == data["modules"][0]["outcome"]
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
        lambda d: d.pop("system"),
        lambda d: d["system"].update(name=" "),
        lambda d: d.update(subsystems=[]),
        lambda d: d["subsystems"][1].update(id="delivery"),
        lambda d: d["subsystems"].append({"id": "nobody", "name": "Unused"}),
        lambda d: d["modules"][0].pop("subsystem"),
        lambda d: d["modules"][0].update(subsystem="absent"),
        lambda d: d["modules"][0].update(input="  "),
        lambda d: d["modules"][0].update(outcome=""),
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
    Architecture[QuotedLocation].model_validate(
        {
            "system": data["system"],
            "subsystems": data["subsystems"][:1],
            "modules": data["modules"][:1],
        }
    )
    data["dependencies"].append(
        {**data["dependencies"][0], "source": "directory", "target": "mail"}
    )
    assert len(Architecture[QuotedLocation].model_validate(data).dependencies) == 2


def test_flat_saved_architecture_still_renders_and_can_be_upgraded(source_repo):
    write(source_repo, "addresses.py", PYTHON_ADDRESSES)
    commit(source_repo)
    prepared_map = prepared(source_repo)
    session = prepared_map["session_id"]
    options = ("--repo", str(source_repo), "--session", session)
    original = diagram()
    assert submit(source_repo, session, original).exit_code == 0
    saved = Path(prepared_map["session_path"]) / "architecture.json"

    def earlier(document):
        return {
            "modules": [
                {
                    **{key: module[key] for key in ("id", "name", "responsibility", "evidence")},
                    "interface": "Routes delivery requests.",
                    "implementation": "Consults local configuration.",
                }
                for module in document["modules"]
            ],
            "dependencies": document["dependencies"],
        }

    legacy = earlier(json.loads(saved.read_text()))
    saved.write_text(json.dumps(legacy))
    # The old flat submission can be read from disk, but a new submission needs the hierarchy.
    assert submit(source_repo, session, earlier(original)).exit_code == 1
    assert json.loads(run("status", *options).stdout)["architecture"] == {
        "modules": 2,
        "dependencies": 1,
    }
    for flags in ((), ("--share",)):
        result = json.loads(run("render", *options, *flags).stdout)
        assert json.loads(Path(result["architecture"]).read_text()) == legacy
        assert embedded(Path(result["view"]).read_text())["architecture"] == legacy
    Draft202012Validator(map_schemas()["architecture.schema.json"]).validate(legacy)
    cite = legacy["modules"][1]["evidence"][0]
    read = run("read", *options, "--evidence", cite["evidence_id"])
    assert json.loads(read.stdout)["text"].strip() == "return address.strip().lower()"
    assert submit(source_repo, session, original).exit_code == 0
    assert json.loads(saved.read_text())["system"] == original["system"]


def test_one_frozen_agent_snapshot_supports_a_cross_language_dependency(source_repo):
    write(source_repo, "client.ts", 'export function getOrder() { return fetch("/orders/1"); }\n')
    write(
        source_repo,
        "api.py",
        '@app.get("/orders/{order_id}")\ndef order(order_id):\n    return store.read(order_id)\n',
    )
    commit(source_repo)
    session = prepared(source_repo, "--engine", "agent")["session_id"]
    caller = {"path": "client.ts", "start_line": 1, "end_line": 1, "quote": 'fetch("/orders/1")'}
    handler = {"path": "api.py", "start_line": 1, "end_line": 3, "quote": "store.read(order_id)"}
    data = {
        "system": {"name": "Order lookup"},
        "subsystems": [
            {"id": "client", "name": "Order client"},
            {"id": "server", "name": "Order service"},
        ],
        "modules": [
            {
                "id": "request",
                "name": "Sample lookup",
                "subsystem": "client",
                "responsibility": "Request the sample order.",
                "input": "A call to getOrder().",
                "outcome": "Returns a promise for the HTTP response.",
                "evidence": [caller],
            },
            {
                "id": "lookup",
                "name": "Order lookup",
                "subsystem": "server",
                "responsibility": "Look up a stored order by ID.",
                "input": "The ID in the request path.",
                "outcome": "Returns the stored order.",
                "evidence": [handler],
            },
        ],
        "dependencies": [
            {
                "source": "request",
                "target": "lookup",
                "label": "Reads the sample order",
                "evidence": [caller, handler],
            }
        ],
    }
    result = submit(source_repo, session, data)
    assert result.exit_code == 0, result.output
    output = json.loads(run("render", "--repo", str(source_repo), "--session", session).stdout)
    edge = json.loads(Path(output["architecture"]).read_text())["dependencies"][0]
    assert [cite["path"] for cite in edge["evidence"]] == ["client.ts", "api.py"]
