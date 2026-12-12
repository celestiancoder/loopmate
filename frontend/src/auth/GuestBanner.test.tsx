// Task 49.2: turning a guest into an account (Req 21.17, 21.20). Supabase is mocked: no network.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ updateUser: vi.fn(), refreshSession: vi.fn() }));
vi.mock('./supabaseClient', () => ({ getSupabase: () => ({ auth }) }));

import { GUEST_TEXT, GuestBanner } from './GuestBanner';
import { clearProgress, linkStage, readProgress, saveProgress, type LinkUser } from './linkAccount';

const guest = (over: Partial<LinkUser> = {}): LinkUser => ({
  id: 'u1',
  isAnonymous: true,
  email: null,
  newEmail: null,
  emailConfirmed: false,
  ...over,
});
const confirmedButStillAnon = guest({ email: 'me@example.com', emailConfirmed: true });
const flush = () => act(async () => {});
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  localStorage.clear();
  auth.updateUser.mockReset().mockResolvedValue({ error: null });
  auth.refreshSession.mockReset().mockResolvedValue({ error: null });
});
afterEach(() => localStorage.clear());

describe('linkStage', () => {
  it('covers every combination', () => {
    expect(linkStage(guest(), null)).toBe('start');
    expect(linkStage(guest({ newEmail: 'me@example.com' }), null)).toBe('confirm'); // started in another tab
    expect(linkStage(guest(), { step: 'email-sent', email: 'me@example.com' })).toBe('confirm');
    expect(linkStage(confirmedButStillAnon, { step: 'email-sent', email: 'me@example.com' })).toBe('password');
    expect(linkStage(guest({ isAnonymous: false, email: 'me@example.com', emailConfirmed: true }), { step: 'email-sent', email: 'x' })).toBe('password');
    expect(linkStage(guest({ isAnonymous: false, email: 'me@example.com', emailConfirmed: true }), null)).toBe('none');
  });

  it('stores only the step and the typed email, per user, and ignores broken values', () => {
    saveProgress('u1', { step: 'email-sent', email: 'me@example.com' });
    expect(JSON.parse(localStorage.getItem('loopmate.linkAccount.u1')!)).toEqual({ step: 'email-sent', email: 'me@example.com' });
    expect(readProgress('u2')).toBeNull();
    localStorage.setItem('loopmate.linkAccount.u3', 'not json');
    expect(readProgress('u3')).toBeNull();
    clearProgress('u1');
    expect(readProgress('u1')).toBeNull();
  });
});

describe('GuestBanner', () => {
  it('without a user it only shows the guest text (unchanged behaviour)', () => {
    render(<GuestBanner />);
    expect(screen.getByRole('status')).toHaveTextContent(GUEST_TEXT);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows nothing for a normal signed-in user', () => {
    const { container } = render(<GuestBanner user={guest({ isAnonymous: false, email: 'a@b.co', emailConfirmed: true })} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('sends the confirmation link to the typed email and moves to the confirm step', async () => {
    render(<GuestBanner user={guest()} />);
    expect(screen.getByText(GUEST_TEXT)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep my work' }));
    type('Email for your account', '  me@example.com ');
    fireEvent.click(screen.getByRole('button', { name: 'Send confirmation link' }));
    await flush();
    expect(auth.updateUser).toHaveBeenCalledWith({ email: 'me@example.com' }, { emailRedirectTo: window.location.origin });
    expect(screen.getByText(/We sent a confirmation link to me@example.com/)).toBeInTheDocument();
    expect(readProgress('u1')).toEqual({ step: 'email-sent', email: 'me@example.com' });
  });

  it('checks the email address before calling Supabase', async () => {
    render(<GuestBanner user={guest()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Keep my work' }));
    type('Email for your account', 'not-an-email');
    fireEvent.click(screen.getByRole('button', { name: 'Send confirmation link' }));
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('valid email');
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it('explains what to do when the email already has an account, and stores nothing', async () => {
    auth.updateUser.mockResolvedValue({ error: { code: 'email_exists', message: 'already registered' } });
    render(<GuestBanner user={guest()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Keep my work' }));
    type('Email for your account', 'taken@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Send confirmation link' }));
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('save each one as a project file');
    expect(readProgress('u1')).toBeNull();
  });

  it('says so when linking is switched off in Supabase', async () => {
    auth.updateUser.mockResolvedValue({ error: { code: 'manual_linking_disabled', message: 'Manual linking is disabled' } });
    render(<GuestBanner user={guest()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Keep my work' }));
    type('Email for your account', 'me@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Send confirmation link' }));
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('not switched on');
  });

  it('"I opened the link" refreshes the session, and "Use a different email" starts over', async () => {
    saveProgress('u1', { step: 'email-sent', email: 'me@example.com' });
    render(<GuestBanner user={guest()} />);
    fireEvent.click(screen.getByRole('button', { name: 'I opened the link' }));
    await flush();
    expect(auth.refreshSession).toHaveBeenCalledOnce();
    expect(screen.getByRole('status')).toHaveTextContent('not confirmed yet');
    fireEvent.click(screen.getByRole('button', { name: 'Use a different email' }));
    expect(readProgress('u1')).toBeNull();
    expect(screen.getByLabelText('Email for your account')).toBeInTheDocument();
  });

  it('after the email is confirmed, sets the password, refreshes the token and finishes', async () => {
    saveProgress('u1', { step: 'email-sent', email: 'me@example.com' });
    render(<GuestBanner user={confirmedButStillAnon} />);
    type('New password', 'short');
    fireEvent.click(screen.getByRole('button', { name: 'Set password' }));
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('at least 6');
    expect(auth.updateUser).not.toHaveBeenCalled();

    type('New password', 'a-good-password');
    fireEvent.click(screen.getByRole('button', { name: 'Set password' }));
    await flush();
    expect(auth.updateUser).toHaveBeenCalledWith({ password: 'a-good-password' });
    expect(auth.refreshSession).toHaveBeenCalledOnce();
    expect(screen.getByRole('status')).toHaveTextContent('Your account is ready');
    expect(readProgress('u1')).toBeNull();
    expect(JSON.stringify(localStorage)).not.toContain('a-good-password');
  });

  it('keeps the step when setting the password fails', async () => {
    saveProgress('u1', { step: 'email-sent', email: 'me@example.com' });
    auth.updateUser.mockResolvedValue({ error: { code: 'weak_password', message: 'Password should be stronger' } });
    render(<GuestBanner user={confirmedButStillAnon} />);
    type('New password', 'abcdefgh');
    fireEvent.click(screen.getByRole('button', { name: 'Set password' }));
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('too weak');
    expect(readProgress('u1')).not.toBeNull();
    expect(auth.refreshSession).not.toHaveBeenCalled();
  });

  it('shows the typed email as plain text', async () => {
    saveProgress('u1', { step: 'email-sent', email: '<img src=x onerror=alert(1)>@x.co' });
    const { container } = render(<GuestBanner user={guest()} />);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText(/<img src=x/)).toBeInTheDocument();
  });
});
