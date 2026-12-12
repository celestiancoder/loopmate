// The signed-in app: top bar, collapsible sidebar and one of two views (home or studio).
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { ProfileMenu } from './ProfileMenu';
import { SIDEBAR_ID, Sidebar } from './Sidebar';
import { StudioView } from './StudioView';
import { useDiscardGuard } from './useDiscardGuard';
import { useHashRoute, VIEW_HASH, type View } from './useHashRoute';
import { useSidebarState } from './useSidebarState';
import type { StorageAdapter } from '../api/storageAdapter';
import { getAudioRuntime } from '../audio/audioRuntime';
import { GuestBanner } from '../auth/GuestBanner';
import type { LinkUser } from '../auth/linkAccount';
import { HomePage } from '../features/home/HomePage';
import { ProjectBar } from '../features/projects/ProjectBar';
import { ProjectList } from '../features/projects/ProjectList';
import type { SaveController } from '../features/projects/saveController';
import { getDefaultStorage } from '../features/projects/useSaveController';
import { getState } from '../store/projectStore';
import { WebAudioWarning } from '../ui/BrowserNotes';
import { LoadingStatus } from '../ui/Feedback';
import { PlusIcon, SidebarIcon } from '../ui/Icons';
import { LoopmateLogo } from '../ui/LoopmateLogo';
import './shell.css';

const PAGE_TITLE: Record<View, string> = { home: 'Home', studio: 'Studio' };
export const MAIN_ID = 'main-content';

export interface AppShellProps {
  userId: string;
  email: string | null;
  isAnonymous: boolean;
  /** The signed-in user for the "keep my work" flow (task 49.2). Without it the banner only shows the guest text. */
  account?: LinkUser;
  /** Injected in tests. The app uses the shared API-backed pair. */
  storage?: { adapter: StorageAdapter; controller: SaveController };
}

export function AppShell({ userId, email, isAnonymous, account, storage }: AppShellProps) {
  const { adapter, controller } = storage ?? getDefaultStorage();
  const { view, navigate } = useHashRoute();
  const { collapsed, toggle } = useSidebarState(view === 'studio');
  const [profileOpen, setProfileOpen] = useState(false);
  const [projectsOpen, setProjectsOpen] = useState(false);
  /** What is being opened right now (text for the status pill, and the project id for a card). */
  const [working, setWorking] = useState<{ text: string; projectId: string | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { guard, dialog } = useDiscardGuard();
  const docWhenListOpened = useRef<unknown>(null);

  // On a view change, move focus to the new content and stop the music when leaving the studio.
  const lastView = useRef(view);
  useEffect(() => {
    if (lastView.current === view) return;
    if (lastView.current === 'studio') {
      try {
        getAudioRuntime().engine.stop();
      } catch {
        // The audio layer is not up, so there is nothing to stop.
      }
    }
    lastView.current = view;
    document.getElementById(MAIN_ID)?.focus();
  }, [view]);

  const failure = useCallback(
    () => controller.getSnapshot().message ?? 'Something went wrong. Please try again.',
    [controller],
  );

  const openStudio = () => navigate('studio');

  const openDemo = () => {
    guard('You have unsaved changes. Open the demo and lose them?', 'Open anyway', () => {
      setNotice(null);
      setWorking({ text: 'Opening the demo...', projectId: null });
      void controller
        .openDemo()
        .then((ok) => (ok ? navigate('studio') : setNotice(failure())))
        .finally(() => setWorking(null));
    });
  };

  const openProject = (id: string) => {
    guard('You have unsaved changes. Open this project and lose them?', 'Open anyway', () => {
      setNotice(null);
      setWorking({ text: 'Opening your project...', projectId: id });
      void controller
        .open(id)
        .then((ok) => (ok ? navigate('studio') : setNotice(failure())))
        .finally(() => setWorking(null));
    });
  };

  const newSong = () => {
    guard('You have unsaved changes. Start a new song and lose them?', 'Start new song', () => {
      controller.startNew();
    });
  };

  const openProjectsList = () => {
    docWhenListOpened.current = getState().doc;
    setProjectsOpen(true);
  };
  const closeProjectsList = () => {
    setProjectsOpen(false);
    // The list closes itself after it opens a project. Then the studio is where that project lives.
    if (getState().doc !== docWhenListOpened.current) navigate('studio');
  };

  const skipToMain = (e: MouseEvent) => {
    e.preventDefault(); // a real jump to #main-content would change the route
    document.getElementById(MAIN_ID)?.focus();
  };

  return (
    <div className="shell" data-view={view} data-collapsed={collapsed}>
      <a className="skip-link" href={`#${MAIN_ID}`} onClick={skipToMain}>
        Skip to main content
      </a>
      <header className="navbar">
        <button
          type="button"
          className="btn-ghost navbar-toggle"
          aria-label="Toggle sidebar"
          aria-expanded={!collapsed}
          aria-controls={SIDEBAR_ID}
          aria-keyshortcuts="Control+B"
          title="Toggle sidebar (Ctrl+B)"
          onClick={toggle}
        >
          <SidebarIcon />
        </button>
        <a
          className="navbar-home"
          href={VIEW_HASH.home}
          aria-label="Loopmate home"
          onClick={(e: MouseEvent) => {
            e.preventDefault();
            navigate('home'); // same path as the sidebar Home link
          }}
        >
          <LoopmateLogo size={24} />
        </a>        <span className="navbar-title">{PAGE_TITLE[view]}</span>
        {view === 'studio' && <ProjectBar storage={{ adapter, controller }} />}
        <div className="navbar-actions">
          {view === 'home' ? (
            <button type="button" className="btn-primary" onClick={openStudio}>
              Open studio
            </button>
          ) : (
            <button type="button" className="btn-primary" onClick={newSong}>
              <PlusIcon />
              New song
            </button>
          )}
          <ProfileMenu open={profileOpen} onOpenChange={setProfileOpen} email={email} isAnonymous={isAnonymous} />
        </div>
      </header>
      <div className="shell-body">
        <Sidebar
          collapsed={collapsed}
          view={view}
          onNavigate={navigate}
          onOpenProjects={openProjectsList}
          onOpenDemo={openDemo}
          onOpenProfile={() => setProfileOpen(true)}
        />
        <div className="shell-main">
          {account ? <GuestBanner user={account} /> : isAnonymous && <GuestBanner />}
          <WebAudioWarning />
          <div id={MAIN_ID} className="shell-content" tabIndex={-1}>
            {view === 'home' ? (
              <HomePage
                adapter={adapter}
                userId={userId}
                onOpenStudio={openStudio}
                onOpenDemo={openDemo}
                onOpenProject={openProject}
                openingId={working?.projectId ?? null}
                notice={notice}
              />
            ) : (
              <StudioView userId={userId} adapter={adapter} controller={controller} />
            )}
          </div>
        </div>
      </div>
      {working && <LoadingStatus className="toast-status">{working.text}</LoadingStatus>}
      {projectsOpen && <ProjectList adapter={adapter} controller={controller} onClose={closeProjectsList} />}
      {dialog}
    </div>
  );
}
