"""An agent's reading of source modules, the interface each offers and its dependencies."""

from __future__ import annotations

from typing import Annotated, Generic, TypeVar

from pydantic import Field, RootModel, StringConstraints, model_validator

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


class System(ContractModel):
    name: Title


class Subsystem(ContractModel):
    id: Identifier
    name: Title


class _Module(ContractModel, Generic[Location]):
    id: Identifier
    name: Title
    responsibility: Description
    evidence: tuple[Location, ...] = Field(min_length=1)


class ArchitectureModule(_Module[Location], Generic[Location]):
    subsystem: Identifier
    input: Description
    outcome: Description


class _LegacyModule(_Module[CitedLocation]):
    interface: Description
    implementation: Description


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


class _Graph(ContractModel, Generic[Location]):
    modules: tuple[_Module[Location], ...] = Field(min_length=1)
    dependencies: tuple[ModuleDependency[Location], ...] = ()

    @model_validator(mode="after")
    def connected_modules_exist(self) -> _Graph:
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

    def counts(self) -> dict[str, int]:
        return {"modules": len(self.modules), "dependencies": len(self.dependencies)}

    def citations(self):
        for section, items in (("modules", self.modules), ("dependencies", self.dependencies)):
            for index, item in enumerate(items):
                for position, citation in enumerate(item.evidence):
                    yield section, index, position, citation


class Architecture(_Graph[Location], Generic[Location]):
    """The system, its named subsystems, and each module's caller-facing behavior."""

    system: System
    subsystems: tuple[Subsystem, ...] = Field(min_length=1)
    modules: tuple[ArchitectureModule[Location], ...] = Field(min_length=1)

    @model_validator(mode="after")
    def modules_belong_to_subsystems(self) -> Architecture:
        groups = {group.id for group in self.subsystems}
        occupied = {module.subsystem for module in self.modules}
        _refuse(
            [
                *_repeated(
                    (("subsystems", i, "id"), group.id) for i, group in enumerate(self.subsystems)
                ),
                *(
                    _missing(("modules", i, "subsystem"), module.subsystem, "subsystem")
                    for i, module in enumerate(self.modules)
                    if module.subsystem not in groups
                ),
            ]
        )
        if empty := groups - occupied:
            raise ValueError("subsystems without modules: " + ", ".join(sorted(empty)))
        return self

    def counts(self) -> dict[str, int]:
        return {"subsystems": len(self.subsystems), **super().counts()}


class _LegacyArchitecture(_Graph[CitedLocation]):
    """Stored by earlier sessions; its descriptions do not establish inputs or outcomes."""

    modules: tuple[_LegacyModule, ...] = Field(min_length=1)


PublishedArchitecture = Architecture[CitedLocation] | _LegacyArchitecture


class ArchitectureDocument(RootModel[PublishedArchitecture]):
    """The two evidenced formats a saved session may render."""
