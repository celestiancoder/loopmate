"""Wire models for publishing (Requirement 26, task 56.2). camelCase JSON, snake_case Python.

These describe the JSON that goes in and out of the API. They are deliberately different from the
database model (`app.db.models.PublishedSong`):

* `PublishRequest` holds only what the owner types. The document, BPM, key and so on are copied
  from the stored project on the server, never taken from the request (Req 26.2).
* `PublishedStatus` is what the OWNER sees about their own song. It has no owner id, project name
  or document, so it can never leak them (Req 26.9).
* `SongSummary` (one feed card) and `SongDetail` (the song page) are what EVERYONE sees. They have no
  owner id, project id, project name or revision either. "Is this mine?" is sent as a true/false
  (`is_mine`) that the server works out, so the owner id itself never leaves the server.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated
from uuid import UUID

from pydantic import Field, field_validator

from app.schemas.project import Model, ProjectDocument, ScaleId, TrackType

TITLE_MAX = 100
DESCRIPTION_MAX = 280
CREDIT_NAME_MAX = 40
DEFAULT_CREDIT = "A Loopmate creator"  # shown when the owner gave no credit name (Req 26.9)


def _strip(value: object) -> object:
    """Trim spaces around text, so "  Night drive " is stored as "Night drive"."""
    return value.strip() if isinstance(value, str) else value


class PublishRequest(Model):
    """Body of PUT /projects/{id}/published. Unknown fields are rejected (from `Model`)."""
    """Anotated puts extra rules"""

    title: Annotated[str, Field(min_length=1, max_length=TITLE_MAX)]
    description: Annotated[str, Field(max_length=DESCRIPTION_MAX)] = ""
    credit_name: Annotated[str | None, Field(min_length=1, max_length=CREDIT_NAME_MAX)] = None

    # mode="before": trim first, then the length rules above check the trimmed text.
    @field_validator("title", "description", mode="before")
    @classmethod
    def _trim(cls, value: object) -> object:
        return _strip(value)

    @field_validator("credit_name", mode="before")
    @classmethod
    def _trim_credit(cls, value: object) -> object:
        # An empty or blank credit means "no credit", so it is stored as NULL.
        value = _strip(value)
        return None if value == "" else value


class PublishedStatus(Model):
    """What the owner sees about their own published song (Req 26.18)."""

    song_id: UUID
    title: str
    description: str
    credit_name: str | None
    published_at: datetime = Field(description="First time it was published.")
    updated_at: datetime = Field(description="Last time it was published again.")


class SongSummary(Model):
    """One card in the public feed (Req 26.11). Safe to show to every signed-in user."""

    id: UUID
    title: str
    credit_name: str = Field(description=f'The credit the owner chose, or "{DEFAULT_CREDIT}".')
    bpm: int
    key: int = Field(description="0 = C, 1 = C#, ... 11 = B.")
    scale: ScaleId
    loop_bars: int
    layers: list[TrackType] = Field(description="The track types that actually contain notes or drum steps.")
    like_count: int
    liked_by_me: bool
    bookmarked_by_me: bool
    is_mine: bool = Field(description="True when the caller published this song.")
    published_at: datetime
    updated_at: datetime


class SongDetail(SongSummary):
    """The song page: everything in the card plus the description and the published document."""

    description: str
    document: ProjectDocument
