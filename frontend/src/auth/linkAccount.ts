// Turning a guest into a real account (Req 21.20, P1; task 49.2). Plain TypeScript, no React.
//
// Supabase links an email to the SAME anonymous user, so the user id does not change and every project and
// decision stays where it is. The flow has two steps because Supabase needs the email confirmed before a
// password can be set:
//
//   1. updateUser({ email }) sends a confirmation link. The user opens it in this browser.
//   2. Once the email is confirmed, updateUser({ password }) sets the password, then refreshSession() gets a
//      token without `is_anonymous`, so the backend applies the normal AI limits.
//
// Between the steps we remember, per user id in localStorage, that a link is in progress. That is the only
// way to know after the confirmation that a password is still missing. Only the stage and the email address
// typed by this user are stored. No token or password is ever stored.

export type LinkStage = 'none' | 'start' | 'confirm' | 'password';

export interface LinkUser {
  id: string;
  isAnonymous: boolean;
  email: string | null;
  /** Supabase's `new_email`: an address waiting for confirmation. */
  newEmail: string | null;
  emailConfirmed: boolean;
}

export interface LinkProgress {
  step: 'email-sent';
  email: string;
}

const KEY = (userId: string) => `loopmate.linkAccount.${userId}`;

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // storage can be blocked by browser settings
  }
}

export function readProgress(userId: string): LinkProgress | null {
  const raw = storage()?.getItem(KEY(userId));
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<LinkProgress>;
    return value.step === 'email-sent' && typeof value.email === 'string' ? { step: 'email-sent', email: value.email } : null;
  } catch {
    return null;
  }
}

export function saveProgress(userId: string, progress: LinkProgress): void {
  storage()?.setItem(KEY(userId), JSON.stringify(progress));
}

export function clearProgress(userId: string): void {
  storage()?.removeItem(KEY(userId));
}

/** Which step to show. Pure, so every case is easy to test. */
export function linkStage(user: LinkUser, progress: LinkProgress | null): LinkStage {
  const confirmed = user.emailConfirmed && user.email !== null && user.email !== '';
  if (progress && confirmed) return 'password'; // the link was opened: a password is still missing
  if (progress || (user.isAnonymous && user.newEmail)) return 'confirm';
  if (user.isAnonymous) return 'start';
  return 'none';
}

/** The email the confirmation link was sent to, for the message. */
export const pendingEmail = (user: LinkUser, progress: LinkProgress | null): string | null =>
  user.newEmail ?? progress?.email ?? null;

/** A plain check before calling Supabase, so obvious typos get a quick message. */
export const looksLikeEmail = (value: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

export const MIN_PASSWORD_LENGTH = 6;
