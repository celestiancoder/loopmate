"""initial schema: published_songs, song_likes, song_bookmarks

Revision ID: 0002
Revises:0001
"""
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

TABLES = ["published_songs", "song_likes", "song_bookmarks"]


def upgrade() -> None:
    # owner_id is a plain uuid with no FK into auth.* (portable, Req 20.11).
    op.execute(
        """
        CREATE TABLE public.published_songs (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          project_id uuid NOT NULL unique references public.projects(id) on delete cascade,
          owner_id uuid NOT NULL,
          title text NOT NULL,
          description text NOT NULL DEFAULT '',
          credit_name text NULL,
          document jsonb NOT NULL,
          bpm int NOT NULL, key int NOT NULL, scale text NOT NULL, loop_bars int NOT NULL, layers text[] NOT NULL DEFAULT '{}',
          published_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT published_songs_title_length_ck CHECK (char_length(title) BETWEEN 1 AND 100),
          CONSTRAINT published_songs_description_length_ck CHECK (char_length(description) <=280),
          CONSTRAINT published_songs_credit_name_length_ck CHECK (credit_name is null or char_length(credit_name) between 1 and 40)
        )
        """
    )
    op.execute("CREATE INDEX published_songs_owner_idx ON public.published_songs (owner_id)")
    op.execute("CREATE INDEX published_songs_feed_idx ON public.published_songs (published_at DESC, id)")

    op.execute(
        """
        CREATE TABLE public.song_likes (
          song_id    uuid references public.published_songs(id) on delete cascade,
          user_id    uuid not null,
          created_at timestamptz not null default now(),
          primary key (song_id, user_id)
        )
        """
    )

    op.execute(
        """
        CREATE TABLE public.song_bookmarks (
          song_id    uuid references public.published_songs(id) on delete cascade,
          user_id    uuid not null,
          created_at timestamptz not null default now(),
          primary key (song_id, user_id)
        )
        """
    )
    op.execute("CREATE INDEX song_bookmarks_user_idx ON public.song_bookmarks (user_id, created_at DESC)")

    # Row Level Security on, with NO policies (Req 20.10).
    for table in TABLES:
        op.execute(f"ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY")

    # Supabase-only roles. Guarded so the migration also runs on plain Postgres.
    op.execute(
        """
        DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
            REVOKE ALL ON public.published_songs, public.song_likes,
              public.song_bookmarks FROM anon;
          END IF;
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
            REVOKE ALL ON public.published_songs, public.song_likes,
              public.song_bookmarks FROM authenticated;
          END IF;
        END $$
        """
    )


def downgrade() -> None:
    """ song_likes and song_bookmarks reference published_songs, so published_songs can't be dropped first."""
    for table in ["song_bookmarks", "song_likes", "published_songs"]:
        op.execute(f"DROP TABLE IF EXISTS public.{table}")
