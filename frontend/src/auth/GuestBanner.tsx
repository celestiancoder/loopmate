// Guest banner and "keep my work" flow (Req 21.17, 21.20; task 49.2).
// Shown to anonymous users, and to a just-linked user until the password is set. All text is plain text.
// Supabase keeps the same user id, so the guest's projects and decisions stay without any copying.
import { useEffect, useState, type FormEvent } from 'react';
import { ALREADY_EXISTS_MESSAGE, runAuth } from './authMessages';
import {
  clearProgress,
  linkStage,
  looksLikeEmail,
  MIN_PASSWORD_LENGTH,
  pendingEmail,
  readProgress,
  saveProgress,
  type LinkUser,
} from './linkAccount';
import { getSupabase } from './supabaseClient';
import { Spinner } from '../ui/Feedback';

export const GUEST_TEXT =
  'You are using the studio as a guest. Your projects are tied to this browser and can be lost, and guests have a small daily AI limit.';
const EXISTING_ACCOUNT_HELP =
  'An account with this email already exists. Your guest projects cannot be moved into it automatically: save each one as a project file, sign in to that account and open the files there.';
const DONE_MS = 8000;

interface Props {
  /** Without a user (older callers and tests) the banner only shows the guest text. */
  user?: LinkUser;
}

export function GuestBanner({ user }: Props) {
  // The stored step is read on every render (a cheap localStorage read), so a sign-in as another user or a
  // change made in another tab is picked up. `bump` re-renders after this component changes it.
  const [, bump] = useState(0);
  const progress = user ? readProgress(user.id) : null;
  const setProgress = () => bump((n) => n + 1);
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!done) return;
    const id = setTimeout(() => setDone(false), DONE_MS);
    return () => clearTimeout(id);
  }, [done]);

  if (done) {
    return (
      <div className="guest-banner guest-banner--done" role="status">
        Your account is ready. Your projects are saved to it, and the normal AI limits apply now.
      </div>
    );
  }
  if (!user) {
    return (
      <div className="guest-banner" role="status">
        {GUEST_TEXT}
      </div>
    );
  }
  const stage = linkStage(user, progress);
  if (stage === 'none') return null;
  const auth = () => getSupabase().auth;

  const sendLink = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    const address = email.trim();
    if (!looksLikeEmail(address)) return setError('Enter a valid email address.');
    setBusy(true);
    const message = await runAuth(() => auth().updateUser({ email: address }, { emailRedirectTo: window.location.origin }));
    setBusy(false);
    if (message) return setError(message === ALREADY_EXISTS_MESSAGE ? EXISTING_ACCOUNT_HELP : message);
    const next = { step: 'email-sent' as const, email: address };
    saveProgress(user.id, next);
    setProgress();
  };

  const checkConfirmed = async () => {
    setError(null);
    setInfo(null);
    setBusy(true);
    const message = await runAuth(() => auth().refreshSession());
    setBusy(false);
    if (message) return setError(message);
    // The session update arrives through onAuthStateChange. If the step did not move on, the link was not opened yet.
    setInfo('If the step does not change, the email is not confirmed yet. Open the link in this browser and try again.');
  };

  const startOver = () => {
    clearProgress(user.id);
    setProgress();
    setError(null);
    setInfo(null);
    setOpen(true);
  };

  const setNewPassword = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < MIN_PASSWORD_LENGTH) return setError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
    setBusy(true);
    let message = await runAuth(() => auth().updateUser({ password }));
    // A new token without is_anonymous, so the backend applies the normal AI limits straight away.
    if (!message) message = await runAuth(() => auth().refreshSession());
    setBusy(false);
    if (message) return setError(message);
    clearProgress(user.id);
    setProgress();
    setPassword('');
    setDone(true);
  };

  const sentTo = pendingEmail(user, progress);

  return (
    <div className="guest-banner" role="region" aria-label="Guest account">
      {stage === 'start' && (
        <>
          <span>{GUEST_TEXT}</span>
          {!open && (
            <button type="button" className="btn-primary" onClick={() => setOpen(true)}>
              Keep my work
            </button>
          )}
          {open && (
            <form className="guest-link-form" onSubmit={(e) => void sendLink(e)} noValidate aria-busy={busy}>
              <label>
                Email for your account
                <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={busy} />
              </label>
              <button type="submit" className="btn-primary" disabled={busy}>
                {busy && <Spinner />}
                Send confirmation link
              </button>
              <button type="button" className="btn-ghost" onClick={() => setOpen(false)} disabled={busy}>
                Not now
              </button>
            </form>
          )}
        </>
      )}

      {stage === 'confirm' && (
        <>
          <span>
            We sent a confirmation link to {sentTo ?? 'your email'}. Open it in this browser to keep your projects. After
            that you can set a password here.
          </span>
          <button type="button" onClick={() => void checkConfirmed()} disabled={busy}>
            {busy && <Spinner />}I opened the link
          </button>
          <button type="button" className="btn-ghost" onClick={startOver} disabled={busy}>
            Use a different email
          </button>
        </>
      )}

      {stage === 'password' && (
        <form className="guest-link-form" onSubmit={(e) => void setNewPassword(e)} noValidate aria-busy={busy}>
          <span>Email confirmed. Set a password so you can sign in from any browser.</span>
          <label>
            New password
            <input
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy}
            />
          </label>
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy && <Spinner />}
            Set password
          </button>
        </form>
      )}

      {error && (
        <p role="alert" className="guest-link-error">
          {error}
        </p>
      )}
      {info && (
        <p role="status" className="guest-link-info">
          {info}
        </p>
      )}
    </div>
  );
}
