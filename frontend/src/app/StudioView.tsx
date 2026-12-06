// The studio: the same slots as before, now shown inside the app shell.
import { AudioErrorBoundary } from './AudioErrorBoundary';
import { EditorPanel } from './EditorPanel';
import { StarterHint } from './StarterHint';
import { StudioBackdrop } from './StudioBackdrop';
import type { StorageAdapter } from '../api/storageAdapter';
import { CoProducerSlot } from '../features/coproducer/CoProducerSlot';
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
}

export function StudioView({ userId, adapter, controller }: Props) {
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
          </>
        }
        editor={<EditorPanel />}
        coproducer={<CoProducerSlot onSave={() => void controller.save()} />}
      />
    </div>
  );
}
