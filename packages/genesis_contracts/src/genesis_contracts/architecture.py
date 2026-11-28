"""An agent's reading of source modules, the interface each offers and its dependencies."""

from __future__ import annotations

from typing import Annotated, Generic, TypeVar

from pydantic import Field, StringConstraints, model_validator

from .business_map import Identifier
from .map_tasks import _missing, _refuse, _repeated
from .models import ContractModel, validate_repo_path

Description = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)
]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class SourceLocation(ContractModel):
    path: str
    start_line: int = Field(ge=1)
    end_line: int = Field(ge=1)

    @model_validator(mode="after")
    def valid_location(self) -> SourceLocation:
        validate_repo_path(self.path)
        if self.end_line < self.start_line:
            raise ValueError("end_line must be >= start_line")
        return self


class QuotedLocation(SourceLocation):
    # Preserve indentation when checking the actual source, but reject a whitespace-only quote.
    quote: str = Field(min_length=1, max_length=400, pattern=r"\S")


class CitedLocation(SourceLocation):
    evidence_id: str = Field(pattern=r"^ev_[0-9a-f]{24}$")


Location = TypeVar("Location", bound=SourceLocation)


class ArchitectureModule(ContractModel, Generic[Location]):
    id: Identifier
    name: Title
    responsibility: Description
    interface: Description
    implementation: Description
    evidence: tuple[Location, ...] = Field(min_length=1)


class ModuleDependency(ContractModel, Generic[Location]):
    source: Identifier
    target: Identifier
    label: Title
    evidence: tuple[Location, ...] = Field(min_length=1)

    @model_validator(mode="after")
    def crosses_a_boundary(self) -> ModuleDependency:
        if self.source == self.target:
            raise ValueError("a dependency must connect two different modules")
        return self


class Architecture(ContractModel, Generic[Location]):
    modules: tuple[ArchitectureModule[Location], ...] = Field(min_length=1)
    dependencies: tuple[ModuleDependency[Location], ...] = ()

    @model_validator(mode="after")
    def connected_modules_exist(self) -> Architecture:
        ids = {module.id for module in self.modules}
        _refuse(
            [
                *_repeated(
                    (("modules", i, "id"), module.id) for i, module in enumerate(self.modules)
                ),
                *_repeated(
                    (("dependencies", i), (edge.source, edge.target))
                    for i, edge in enumerate(self.dependencies)
                ),
                *(
                    _missing(("dependencies", i, endpoint), module, "module")
                    for i, edge in enumerate(self.dependencies)
                    for endpoint, module in (("source", edge.source), ("target", edge.target))
                    if module not in ids
                ),
            ]
        )
        return self

    def citations(self):
        for section, items in (("modules", self.modules), ("dependencies", self.dependencies)):
            for index, item in enumerate(items):
                for position, citation in enumerate(item.evidence):
                    yield section, index, position, citation
