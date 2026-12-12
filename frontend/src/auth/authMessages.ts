// Turns Supabase auth errors into plain-language text (Req 21.3, 17.11).
import { SUPABASE_TIMEOUT_MS } from './useSession';

export const UNAVAILABLE_MESSAGE =
  'Sign-in is unavailable right now. The service may be paused or your connection may be down. Please try again in a moment.';

export const ALREADY_EXISTS_MESSAGE = 'An account with this email already exists. Try signing in instead.';
export const LINKING_OFF_MESSAGE =
  'Turning a guest into an account is not switched on for this app yet. Save your project as a file to keep it.';

interface AuthErrorLike {
  message?: string;
  code?: string;
  status?: number;
}

export function plainAuthError(error: AuthErrorLike): string {
  const code = error.code ?? '';
  const text = (error.message ?? '').toLowerCase();
  if (code === 'invalid_credentials' || text.includes('invalid login credentials')) {
    return 'That email and password do not match. Check them and try again.';
  }
  if (code === 'email_not_confirmed' || text.includes('email not confirmed')) {
    return 'Please confirm your email first. Check your inbox for the confirmation link.';
  }
  if (
    code === 'user_already_exists' ||
    code === 'email_exists' ||
    text.includes('already registered') ||
    text.includes('already been registered')
  ) {
    return ALREADY_EXISTS_MESSAGE;
  }
  if (code === 'manual_linking_disabled' || text.includes('manual linking')) {
    return LINKING_OFF_MESSAGE;
  }
  if (code === 'weak_password' || text.includes('password should')) {
    return 'That password is too weak. Use at least 6 characters, and a mix of letters and numbers is better.';
  }
  if (code === 'email_address_invalid' || text.includes('invalid email') || text.includes('unable to validate email')) {
    return 'That email address does not look right. Check it and try again.';
  }
  if (code === 'anonymous_provider_disabled' || text.includes('anonymous sign-ins are disabled')) {
    return 'Guest mode is not turned on for this project. Please sign up with an email instead.';
  }
  if (code === 'over_request_rate_limit' || code === 'over_email_send_rate_limit' || error.status === 429) {
    return 'Too many attempts. Please wait a minute and try again.';
  }
  if (text.includes('failed to fetch') || text.includes('network') || (error.status ?? 0) >= 500) {
    return UNAVAILABLE_MESSAGE;
  }
  return 'Something went wrong. Please try again.';
}

/** Runs an auth call and returns an error message, or null on success. Never throws. */
export async function runAuth(
  call: () => Promise<{ error: AuthErrorLike | null }>,
): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), SUPABASE_TIMEOUT_MS);
    });
    const result = await Promise.race([call(), timeout]);
    if (result === 'timeout') return UNAVAILABLE_MESSAGE;
    return result.error ? plainAuthError(result.error) : null;
  } catch {
    return UNAVAILABLE_MESSAGE;
  } finally {
    clearTimeout(timer);
  }
}
