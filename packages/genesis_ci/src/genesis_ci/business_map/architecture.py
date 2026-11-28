"""Accept and render a module diagram against the frozen source of either map engine."""

from pathlib import Path
from tempfile import TemporaryDirectory

from genesis_contracts.architecture import Architecture, CitedLocation, QuotedLocation
from genesis_contracts.map_tasks import EvidenceCite
from genesis_contracts.models import EvidenceRef, ReferenceRange

from genesis_ci.source_snapshot import FrozenSourceSnapshot

from .loop import HEAD, LoopError, cited_range, read_source
from .store import write_json

ARCHITECTURE_FILE = "architecture.json"


def save_architecture(workspace, raw) -> dict:
    submission = Architecture[QuotedLocation].model_validate(raw)
    source = workspace.snapshot.source
    result = submission.model_dump(mode="json")
    errors = []
    for section, index, position, citation in submission.citations():
        at = f"{section}[{index}].evidence[{position}]"
        span = cited_range(source, EvidenceCite(**citation.model_dump()), at, errors)
        if span is not None:
            ref = source.evidence(HEAD, citation.path, span)
            result[section][index]["evidence"][position] = {
                **citation.model_dump(exclude={"quote"}),
                "evidence_id": ref.evidence_id,
            }
    if errors:
        raise LoopError(
            "invalid_architecture", "Some citations do not match the frozen source.", errors
        )
    # Replacing one whole document keeps concurrent submissions and renders coherent.
    with TemporaryDirectory(dir=workspace.root) as folder:
        staged = Path(folder) / ARCHITECTURE_FILE
        write_json(staged, result)
        staged.replace(workspace.root / ARCHITECTURE_FILE)
    return {
        "status": "accepted",
        "modules": len(submission.modules),
        "dependencies": len(submission.dependencies),
    }


def stored_architecture(root: Path) -> Architecture[CitedLocation] | None:
    path = root / ARCHITECTURE_FILE
    if not path.is_file():
        return None
    return Architecture[CitedLocation].model_validate_json(path.read_bytes())


def load_architecture(
    root: Path, source: FrozenSourceSnapshot
) -> tuple[Architecture[CitedLocation] | None, tuple[EvidenceRef, ...]]:
    architecture = stored_architecture(root)
    if architecture is None:
        return None, ()
    refs = {}
    for _, _, _, cite in architecture.citations():
        span = ReferenceRange(start_line=cite.start_line, end_line=cite.end_line)
        try:
            ref = source.evidence(HEAD, cite.path, span)
        except KeyError as error:
            raise ValueError(
                f"architecture cites a file outside the snapshot: {cite.path}"
            ) from error
        if ref.evidence_id != cite.evidence_id:
            raise ValueError(
                f"architecture evidence disagrees with the snapshot: {cite.evidence_id}"
            )
        refs[ref.evidence_id] = ref
    return architecture, tuple(refs.values())


def read_architecture_evidence(workspace, evidence_id: str) -> dict:
    """Look up a source reference that was first cited by the module diagram."""
    if (workspace.root / ARCHITECTURE_FILE).is_file():
        source = workspace.snapshot.source
        _, refs = load_architecture(workspace.root, source)
        for ref in refs:
            if ref.evidence_id == evidence_id:
                return read_source(source, ref)
    raise LoopError("unknown_evidence", f"No evidence {evidence_id} in this session.")
