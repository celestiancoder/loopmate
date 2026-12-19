// The studio: the same slots as before, now shown inside the app shell.
import { AudioErrorBoundary } from './AudioErrorBoundary';
import { EditorPanel } from './EditorPanel';
import { StarterHint } from './StarterHint';
import { StudioBackdrop } from './StudioBackdrop';
import type { StorageAdapter } from '../api/storageAdapter';
import { CoProducerSlot } from '../features/coproducer/CoProducerSlot';
import { PublishPanel } from '../features/discover/PublishPanel';
import type { SaveController } from '../features/projects/saveController';
import { GeneratePanel } from '../features/studio/GeneratePanel';
import { StudioLayout } from '../features/studio/StudioLayout';
import { TransportBar } from '../features/studio/TransportBar';
import { UndoRedoControls } from '../features/studio/UndoRedoControls';
import { TrackList } from '../features/tracks/TrackList';

interface Props {
  userId: string;
  adapter: StorageAdapter;
  controller: SaveController;
  /** [56.8] Guests see why they cannot publish. */
  isAnonymous?: boolean;
}

export function StudioView({ userId, adapter, controller, isAnonymous = false }: Props) {
  return (
    <div className="studio-stage">
      <StudioBackdrop />
      <StarterHint userId={userId} adapter={adapter} controller={controller} />
      <StudioLayout
        transport={
          <>
            <AudioErrorBoundary>
              <TransportBar />
            </AudioErrorBoundary>
            <UndoRedoControls />
          </>
        }
        trackList={
          <>
            <TrackList />
            <GeneratePanel />
            {/* [56.8] publish the saved project, below Generate */}
            <PublishPanel isAnonymous={isAnonymous} />
          </>
        }
        editor={<EditorPanel />}
        coproducer={<CoProducerSlot onSave={() => void controller.save()} />}
      />
    </div>
  );
}
