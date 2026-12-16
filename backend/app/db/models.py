"""SQLAlchemy models. Mirrors design.md "PostgreSQL schema".

owner_id is a plain UUID on purpose: no foreign key into Supabase's `auth` schema, so the
same schema runs on any Postgres (Req 20.11).
"""

import datetime as dt
import uuid
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    ForeignKey,
    Index,
    Integer,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from sqlalchemy.types import DateTime


class Base(DeclarativeBase):
    pass


def _now() -> Any:
    return mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class Project(Base):
    __tablename__ = "projects"
    __table_args__ = (
        CheckConstraint("char_length(name) BETWEEN 1 AND 100", name="projects_name_length_ck"),
        Index("projects_owner_name_uq", "owner_id", func.lower(text("name")), unique=True),
        Index("projects_owner_updated_idx", "owner_id", text("updated_at DESC")),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    owner_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    document: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    schema_version: Mapped[int] = mapped_column(Integer, nullable=False)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("1"))
    created_at: Mapped[dt.datetime] = _now()
    updated_at: Mapped[dt.datetime] = _now()


class DecisionRecord(Base):
    __tablename__ = "decision_records"
    __table_args__ = (
        Index("decisions_project_idx", "owner_id", "project_id", text("created_at DESC")),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    project_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    owner_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    suggestion_id: Mapped[str] = mapped_column(Text, nullable=False)
    layer: Mapped[str] = mapped_column(Text, nullable=False)
    outcome: Mapped[str] = mapped_column(Text, nullable=False)
    provider: Mapped[str] = mapped_column(Text, nullable=False)
    features: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    cited_decision_ids: Mapped[list[Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'[]'::jsonb")
    )
    edit_summary: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class AiRequestLog(Base):
    __tablename__ = "ai_request_logs"
    __table_args__ = (Index("ai_logs_owner_time_idx", "owner_id", text("created_at DESC")),)

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    owner_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    project_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    kind: Mapped[str] = mapped_column(Text, nullable=False)  # recommend or refine
    prompt_version: Mapped[str | None] = mapped_column(Text, nullable=True)
    provider: Mapped[str | None] = mapped_column(Text, nullable=True)
    model: Mapped[str | None] = mapped_column(Text, nullable=True)
    latency_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    input_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    output_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    outcome: Mapped[str] = mapped_column(Text, nullable=False)
    fallback_cause: Mapped[str | None] = mapped_column(Text, nullable=True)
    rejection_reasons: Mapped[list[Any] | None] = mapped_column(JSONB, nullable=True)
    cache_hit: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("false"))
    counts_toward_quota: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=text("false")
    )
    user_feedback: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[dt.datetime] = _now()


class AiResponseCache(Base):
    __tablename__ = "ai_response_cache"
    __table_args__ = (Index("ai_cache_expiry_idx", "expires_at"),)

    cache_key: Mapped[str] = mapped_column(Text, primary_key=True)
    response: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    expires_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[dt.datetime] = _now()

class PublishedSong(Base):
    """A public, read-only copy of a saved project (Req 26). Published by its owner, read by everyone signed in."""

    __tablename__ = "published_songs"
    __table_args__ = (
        CheckConstraint("char_length(title) BETWEEN 1 AND 100", name="published_songs_title_length_ck"),
        CheckConstraint("char_length(description) <= 280", name="published_songs_description_length_ck"),
        CheckConstraint(
            "credit_name IS NULL OR char_length(credit_name) BETWEEN 1 AND 40",
            name="published_songs_credit_name_length_ck",
        ),
        Index("published_songs_owner_idx", "owner_id"),
        Index("published_songs_feed_idx", text("published_at DESC"), "id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    # unique=True: at most one published song per project (Req 26.6).
    project_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, unique=True
    )
    owner_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, server_default=text("''"))
    credit_name: Mapped[str | None] = mapped_column(Text, nullable=True)
    document: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    bpm: Mapped[int] = mapped_column(Integer, nullable=False)
    key: Mapped[int] = mapped_column(Integer, nullable=False)
    scale: Mapped[str] = mapped_column(Text, nullable=False)
    loop_bars: Mapped[int] = mapped_column(Integer, nullable=False)
    layers: Mapped[list[str]] = mapped_column(ARRAY(Text), nullable=False, server_default=text("'{}'"))
    published_at: Mapped[dt.datetime] = _now()
    updated_at: Mapped[dt.datetime] = _now()


class SongLike(Base):
    """One like by one user on one song. The two-column primary key makes a second like impossible (Req 26.12)."""

    __tablename__ = "song_likes"

    song_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("published_songs.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    created_at: Mapped[dt.datetime] = _now()


class SongBookmark(Base):
    """A private bookmark by one user on one song (Req 26.14). Same keys as SongLike."""

    __tablename__ = "song_bookmarks"
    __table_args__ = (Index("song_bookmarks_user_idx", "user_id", text("created_at DESC")),)

    song_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("published_songs.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    created_at: Mapped[dt.datetime] = _now()

