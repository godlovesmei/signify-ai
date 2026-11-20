from typing import Annotated, Literal
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, model_validator

Coordinate = Annotated[FiniteFloat, Field(ge=-2, le=3)]


class WordSequence(BaseModel):
    model_config = ConfigDict(extra="forbid")
    attempt_id: UUID
    model_version: str = Field(min_length=1, max_length=100)
    feature_version: str = Field(min_length=1, max_length=100)
    extractor_id: str = Field(pattern=r"^[0-9a-f]{64}$")
    final: Literal[True] = True
    orientation: Literal["unmirrored"] = "unmirrored"
    width: int = Field(strict=True, ge=16, le=8192)
    height: int = Field(strict=True, ge=16, le=8192)
    timestamps_ms: list[Annotated[FiniteFloat, Field(ge=0)]] = Field(min_length=2, max_length=150)
    landmarks: list[list[list[Coordinate]]] = Field(min_length=2, max_length=150)
    mask: list[list[Literal[0, 1]]] = Field(min_length=2, max_length=150)

    @model_validator(mode="after")
    def consistent_shape(self):
        n = len(self.timestamps_ms)
        if len(self.landmarks) != n or len(self.mask) != n:
            raise ValueError("Landmark, mask and timestamp counts must match.")
        if any(len(frame) != 49 or any(len(point) != 2 for point in frame) for frame in self.landmarks):
            raise ValueError("Each frame must contain 49 xy points.")
        if any(len(frame) != 49 for frame in self.mask):
            raise ValueError("Each frame requires 49 mask entries.")
        if any(b <= a for a, b in zip(self.timestamps_ms, self.timestamps_ms[1:])):
            raise ValueError("Timestamps must strictly increase.")
        if self.timestamps_ms[-1] - self.timestamps_ms[0] > 7000:
            raise ValueError("One segment must not exceed seven seconds.")
        return self

