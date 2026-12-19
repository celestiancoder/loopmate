// [56.7] One song in the feed or in the bookmarks list (Req 26.11).
// Every text from the server (title, credit) is a React text node, never HTML (Req 26.17).
import type { SongsApi, SongSummary } from '../../api/songsClient';
import { songHash } from '../../app/useHashRoute';
import { TRACK_COLOURS } from '../../ui/theme';
import { BookmarkButton, LikeButton } from './MarkButtons';
import { songFacts } from './songText';

interface Props {
  song: SongSummary;
  api: SongsApi;
  isAnonymous: boolean;
}

// ---- [56.7] the layer chips, coloured like the tracks in the studio ----

export function LayerChips({ layers }: { layers: SongSummary['layers'] }) {
  if (layers.length === 0) return null;
  return (
    <ul className="layer-chips" aria-label="Layers">
      {layers.map((layer) => (
        <li key={layer} className="layer-chip" style={{ background: TRACK_COLOURS[layer] }}>
          {layer}
        </li>
      ))}
    </ul>
  );
}

// ---- [56.7] the card: title link, credit, facts, chips, like and bookmark ----

export function SongCard({ song, api, isAnonymous }: Props) {
  return (
    <article className="song-card" aria-labelledby={`song-${song.id}`}>
      <h3 id={`song-${song.id}`} className="song-card-title">
        <a href={songHash(song.id)}>{song.title}</a>
      </h3>
      <p className="song-card-credit">
        by {song.creditName}
        {song.isMine && <span className="song-mine"> · yours</span>}
      </p>
      <p className="song-card-facts">{songFacts(song)}</p>
      <LayerChips layers={song.layers} />
      <div className="song-card-actions">
        <LikeButton
          songId={song.id}
          api={api}
          liked={song.likedByMe}
          count={song.likeCount}
          isAnonymous={isAnonymous}
        />
        <BookmarkButton songId={song.id} api={api} bookmarked={song.bookmarkedByMe} />
      </div>
    </article>
  );
}
