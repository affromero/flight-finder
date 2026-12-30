'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { getCountryProfile } from '@/lib/scraper/country-profiles';
import type { VpnProviderType } from '@/lib/scraper/vpn/types';
import styles from './VpnPreferences.module.css';

export interface VpnReadiness { provider: string; configured: boolean; sidecarRunning: boolean; ready: boolean; connected?: boolean; countries?: string[]; error?: string }
export function vpnStatusKey(status: VpnReadiness) {
  if (status.provider === 'none') return 'disabledOption';
  if (!status.configured) return 'statusNotSetUp';
  if (status.error || !status.ready) return 'statusSidecarOffline';
  return status.connected === true ? 'statusConnected' : 'statusReady';
}

/** A slow response from the previous selection must never replace a newer check. */
export function useVpnReadiness(initial: VpnReadiness | null = null) {
  const [status, setStatus] = useState(initial);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  const refresh = useCallback(async () => {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setStatus(null);
    try {
      const response = await fetch('/api/vpn/status', { cache: 'no-store', signal: request.signal });
      if (!response.ok) return null;
      const checked = await response.json();
      if (request.signal.aborted || !checked.ok || typeof checked.data?.ready !== 'boolean') return null;
      const current: VpnReadiness = checked.data;
      setStatus(current);
      return current;
    } catch {
      return null;
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }, []);
  return { status, refresh };
}

interface Preferences { vpnProvider: string | null; vpnCountries: string[]; updatedAt: string; providerRevision: number }
interface Props {
  provider: string;
  countries: string[];
  revision: Pick<Preferences, 'updatedAt' | 'providerRevision'>;
  onProviderChange: (provider: VpnProviderType) => void;
  onCountriesChange: (countries: string[]) => void;
  onSaved: (config: Preferences) => void;
  refresh: () => Promise<VpnReadiness | null>;
  status: VpnReadiness | null;
  disabled?: boolean;
  setupRequired?: boolean;
  onBusyChange: (busy: boolean) => void;
}

export function VpnPreferences({ provider, countries, revision, onProviderChange, onCountriesChange, onSaved, refresh, status, disabled, setupRequired, onBusyChange }: Props) {
  const t = useTranslations('Settings.vpn');
  const [text, setText] = useState(countries.join(', '));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function save() {
    if (busy || disabled || setupRequired) return;
    const selected = [...new Set(text.toUpperCase().split(/[,\s]+/).filter(Boolean))];
    if (selected.some(country => !/^[A-Z]{2}$/.test(country) || (provider === 'mullvad' && !getCountryProfile(country)))) {
      setMessage(t('invalidCountries')); return;
    }
    setBusy(true); onBusyChange(true); setMessage('');
    try {
      const response = await fetch('/api/admin/config', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vpnProvider: provider === 'none' ? null : provider, vpnCountries: selected,
          expectedUpdatedAt: revision.updatedAt, expectedRevision: revision.providerRevision }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw Error(data.error || t('saveFailed'));
      onCountriesChange(selected); onSaved(data.data);
      setText(selected.join(', '));
      const checked = await refresh();
      const verified = checked?.provider === provider && !checked.error && (provider === 'none' || checked.ready);
      setMessage(t(verified ? 'configured' : 'savedReadinessFailed'));
    } catch (error) { setMessage(error instanceof Error ? error.message : t('saveFailed')); }
    finally { setBusy(false); onBusyChange(false); }
  }

  const current = status?.provider === provider ? status : null;
  return <div className={styles.root}>
    <label className={styles.field}>{t('providerLabel')}
      <select value={provider} disabled={busy || disabled} onChange={event => onProviderChange(event.target.value as VpnProviderType)}>
        <option value="none">{t('disabledOption')}</option><option value="expressvpn">ExpressVPN</option><option value="mullvad">Mullvad via Tailscale</option>
      </select>
    </label>
    <label className={styles.field}>{t('countriesLabel')}
      <input value={text} disabled={busy || disabled} placeholder="US, DE, GB" onChange={event => {
        setText(event.target.value);
        onCountriesChange([...new Set(event.target.value.toUpperCase().split(/[,\s]+/).filter(Boolean))]);
      }} />
    </label>
    <p className={styles.hint}>{t('countriesHint')}</p>
    {provider === 'mullvad' && <p className={styles.hint}>{t('mullvadSetup')} <a href="https://tailscale.com/docs/features/exit-nodes/mullvad-exit-nodes" target="_blank" rel="noopener noreferrer">{t('setupGuide')}</a></p>}
    {current && <p role="status">{t(vpnStatusKey(current))}{current.countries && current.countries.length > 0 ? ': ' + current.countries.join(', ') : ''}</p>}
    {setupRequired && <p className={styles.hint}>{t('installerSetup')}</p>}
    <div className={styles.actions}><button type="button" disabled={busy || disabled || setupRequired} onClick={() => void save()}>{busy ? t('saving') : t('savePreferences')}</button>
      {message && <span role="status">{message}</span>}</div>
  </div>;
}
