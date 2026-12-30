/** @vitest-environment jsdom */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from 'next-intl/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import HomePage from '@/app/page';
import SettingsPage from '@/app/settings/page';

vi.unmock('next-intl');
// Resolve the nested server component before React mounts the page in jsdom.
vi.mock('@/components/Footer', async (original) => {
  const { Footer } = await original<typeof import('@/components/Footer')>();
  const footer = await Footer();
  return { Footer: () => footer };
});
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/lib/admin-guard', () => ({ verifyAdminSessionRevocable: async () => false }));
vi.mock('@/lib/multi-user', () => ({ isMultiUserEnabled: async () => false }));
vi.mock('@/lib/user-auth', () => ({ getCurrentProfile: async () => null }));

afterEach(() => vi.unstubAllGlobals());

async function openPreferences({
  hasCode = true, saveResponse, managed = false, connected = true, ready = true, firstStatus,
}: {
  hasCode?: boolean; saveResponse?: Promise<Response>; managed?: boolean;
  connected?: boolean; ready?: boolean; firstStatus?: Promise<Response>;
} = {}) {
  const writes: unknown[] = [];
  const config = {
    provider: 'openai', model: 'demo', providerCredentials: [], scrapeInterval: 3,
    expressVpnManaged: managed,
    vpnProvider: hasCode || managed ? 'expressvpn' : null, vpnCountries: ['US'], hasVpnActivationCode: hasCode,
    updatedAt: '2026-06-08T00:00:00Z', providerRevision: 2,
  };
  vi.stubGlobal('fetch', async (path: string, options?: RequestInit) => {
    if (path === '/api/access/capabilities') return Response.json({ password: true, passkeys: false });
    if (path === '/api/access/session') {
      return Response.json({ expiresAt: Date.now() + 60_000, principal: { id: 'demo', name: 'Demo', role: 'owner' } });
    }
    if (options?.method === 'PATCH') {
      writes.push(JSON.parse(String(options.body)));
      if (saveResponse) return saveResponse;
    }
    if (path === '/api/admin/config') return Response.json({ ok: true, data: config });
    if (path === '/api/vpn/status') {
      if (firstStatus) {
        const initial = firstStatus;
        firstStatus = undefined;
        return initial;
      }
      return Response.json({ ok: true, data: { provider: config.vpnProvider, configured: hasCode || managed, connected, ready: ready && (hasCode || managed) } });
    }
    return Response.json({ ok: true, data: {} });
  });
  render(<NextIntlClientProvider locale="en" messages={await getMessages()}><SettingsPage /></NextIntlClientProvider>);
  return { providers: await screen.findByLabelText('VPN provider'), writes };
}

describe('VPN provider availability', () => {
  it('distinguishes the Tailscale add-on from unavailable providers on the public page', async () => {
    render(<NextIntlClientProvider locale="en" messages={await getMessages()}>{await HomePage()}</NextIntlClientProvider>);
    fireEvent.click(screen.getByText('VPN Price Comparison'));
    const card = (name: string) => screen.getByText(name).parentElement;
    expect(card('ExpressVPN')).toHaveTextContent('Supported');
    expect(card('Mullvad')).toHaveTextContent('Tailscale add-on');
    expect(card('NordVPN')).toHaveTextContent('Unavailable');
    expect(card('Custom Proxy')).toHaveTextContent('Coming soon');
  });

  it('preserves live readiness and keeps NordVPN out of the provider selector', async () => {
    const { providers, writes } = await openPreferences();
    expect(providers).toHaveValue('expressvpn');
    expect(within(providers).queryByRole('option', { name: /NordVPN/ })).toBeNull();
    const express = screen.getByRole('button', { name: /ExpressVPN/ });
    expect(express).toHaveTextContent('Connected');
    expect(express).toHaveTextContent('activation code');
    expect(screen.getByText('NordVPN').parentElement).toHaveTextContent('Unavailable');
    expect(screen.getByText('No release date yet.')).toBeVisible();
    const mullvad = screen.getByRole('button', { name: /Mullvad/ });
    expect(mullvad).toHaveTextContent('Not set up');
    fireEvent.click(mullvad);
    expect(providers).toHaveValue('mullvad');
    expect(mullvad).toHaveTextContent('Mullvad add-on for Tailscale');
    expect(screen.getByRole('link', { name: 'Setup guide' })).toHaveAttribute('href', 'https://tailscale.com/docs/features/exit-nodes/mullvad-exit-nodes');
    fireEvent.click(express);
    expect(providers).toHaveValue('expressvpn');
    expect(express).toHaveAttribute('aria-pressed', 'true');
    expect(mullvad).toHaveAttribute('aria-pressed', 'false');
    expect(writes).toEqual([]);
  });

  it('directs new installations to the installer without soliciting a second code', async () => {
    const { providers, writes } = await openPreferences({ hasCode: false });
    fireEvent.click(screen.getByRole('button', { name: /ExpressVPN/ }));
    expect(providers).toHaveValue('expressvpn');
    expect(screen.queryByPlaceholderText('Paste code')).toBeNull();
    expect(screen.getByText(/Choose ExpressVPN in the installer/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save VPN preferences' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /ExpressVPN/ })).toHaveTextContent('Not set up');
    expect(writes).toEqual([]);
  });

  it.each([false, true])('shows an idle managed container with a saved code of %s without offering to edit it', async (hasCode) => {
    const { providers, writes } = await openPreferences({ hasCode, managed: true, connected: false });
    expect(providers).toHaveValue('expressvpn');
    const card = screen.getByRole('button', { name: /ExpressVPN/ });
    expect(card).toHaveTextContent('VPN ready');
    expect(screen.queryByText('Connected')).toBeNull();
    expect(screen.queryByPlaceholderText('Paste code')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull();
    expect(screen.getByText(/container reads the activation code/)).toBeVisible();
    expect(writes).toEqual([]);
  });

  it('shows a managed container failure even when an older activation code is stored', async () => {
    await openPreferences({ managed: true, connected: false, ready: false });
    expect(screen.getByRole('button', { name: /ExpressVPN/ })).toHaveTextContent('Container unavailable');
    expect(screen.queryByText('Connected')).toBeNull();
    expect(screen.queryByText('Code saved')).toBeNull();
  });

  it('shows an unavailable status if the initial check fails', async () => {
    await openPreferences({ managed: true, firstStatus: Promise.resolve(new Response('', { status: 503 })) });
    expect(await screen.findByText('VPN status unavailable. Reload to try again.')).toBeVisible();
  });

  it('does not overwrite a fresh idle result with an earlier connected response', async () => {
    let complete!: (response: Response) => void;
    const firstStatus = new Promise<Response>(resolve => { complete = resolve; });
    await openPreferences({ managed: true, connected: false, firstStatus });
    fireEvent.click(screen.getByRole('button', { name: 'Save VPN preferences' }));
    await screen.findByText('VPN configured');
    await act(async () => {
      complete(Response.json({ ok: true, data: { provider: 'expressvpn', configured: true, ready: true, connected: true } }));
      await firstStatus;
    });
    expect(screen.getByRole('button', { name: /ExpressVPN/ })).toHaveTextContent('VPN ready');
    expect(screen.queryByText('Connected')).toBeNull();
  });

  it('discards a replacement on cancel and preserves the pending provider choice', async () => {
    const { providers, writes } = await openPreferences();
    fireEvent.click(screen.getByRole('button', { name: /Mullvad/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    const field = screen.getByLabelText('ExpressVPN Activation Code');
    expect(field).toBeVisible();
    expect(field).toHaveFocus();
    expect(field).toHaveValue('');
    expect(field).toHaveAttribute('type', 'password');
    fireEvent.change(field, { target: { value: 'sample-activation' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(providers).toHaveValue('mullvad');
    expect(screen.queryByPlaceholderText('Paste code')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    expect(screen.getByLabelText('ExpressVPN Activation Code')).toHaveValue('');
    expect(writes).toEqual([]);
  });

  it('keeps a rejected edit retryable and blocks conflicting changes during the save', async () => {
    let finishSave!: (response: Response) => void;
    const save = new Promise<Response>(resolve => { finishSave = resolve; });
    const { providers } = await openPreferences({ saveResponse: save });
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    const field = screen.getByLabelText('ExpressVPN Activation Code');
    fireEvent.change(field, { target: { value: 'sample-activation' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update Code' }));
    expect(field).toBeDisabled();
    expect(providers).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Mullvad/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /ExpressVPN/ })).toBeDisabled();
    finishSave(Response.json({ ok: false, error: 'Configuration changed.' }, { status: 409 }));
    expect(await screen.findByText('Configuration changed.')).toBeVisible();
    expect(providers).toBeEnabled();
    expect(field).toHaveValue('sample-activation');
    expect(screen.getByRole('button', { name: 'Update Code' })).toBeEnabled();
  });

  it('submits only a nonblank replacement with the current revision and hides the editor again', async () => {
    const { writes } = await openPreferences();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    const field = screen.getByLabelText('ExpressVPN Activation Code');
    const save = screen.getByRole('button', { name: 'Update Code' });
    fireEvent.change(field, { target: { value: '   ' } });
    expect(save).toBeDisabled();
    fireEvent.change(field, { target: { value: 'sample-activation' } });
    fireEvent.click(save);
    expect(await screen.findByRole('button', { name: 'Change' })).toBeVisible();
    expect(screen.queryByDisplayValue('sample-activation')).toBeNull();
    expect(writes).toEqual([{
      vpnActivationCode: 'sample-activation', vpnProvider: 'expressvpn',
      expectedUpdatedAt: '2026-06-08T00:00:00Z', expectedRevision: 2,
    }]);
  });
});
