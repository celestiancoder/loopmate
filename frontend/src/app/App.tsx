import { AppShell } from './AppShell';
import { ConfigErrorScreen } from '../auth/ConfigErrorScreen';
import { SignIn } from '../auth/SignIn';
import { isSupabaseConfigured } from '../auth/supabaseClient';
import { UNAVAILABLE_MESSAGE } from '../auth/authMessages';
import { useSession } from '../auth/useSession';
import { Spinner } from '../ui/Feedback';
import { initAudioRuntime } from '../audio/audioRuntime';
import { getState, subscribe } from '../store/projectStore';

// Give the audio layer read-only access to the store, once. No sound is created yet.
initAudioRuntime(getState, subscribe);

function GatedApp() {
  const { session, status, isAnonymous } = useSession();

  if (status === 'loading') {
    return (
      <div className="app-loading">
        <p role="status" className="loading-status">
          <Spinner />
          Loading...
        </p>
      </div>
    );
  }
  if (!session) {
    return <SignIn unavailableNotice={status === 'unavailable' ? UNAVAILABLE_MESSAGE : undefined} />;
  }
  // After sign-in the user lands on the home page. A #/studio address goes straight to the studio.
  const user = session.user;
  const account = {
    id: user.id,
    isAnonymous,
    email: user.email || null,
    newEmail: user.new_email || null,
    emailConfirmed: Boolean(user.email_confirmed_at),
  };
  return <AppShell userId={user.id} email={user.email ?? null} isAnonymous={isAnonymous} account={account} />;
}

export function App() {
  if (!isSupabaseConfigured()) return <ConfigErrorScreen />;
  return <GatedApp />;
}
