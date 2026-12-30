'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import type { ProviderFieldsPatch, ProviderFieldStatus } from 'thesidedoor/react';
import { ProviderCredentialFields } from '@/components/ProviderCredentialFields/ProviderCredentialFields';
import { InstanceVerification } from '@/components/ProviderCredentialFields/InstanceVerification';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useTranslations, useLocale } from 'next-intl';
import { LOCALES, LOCALE_LABELS, LOCALE_COOKIE, isLocale } from '@/i18n/locales';
import { ThemePicker } from '@/components/ThemePicker/ThemePicker';
import { ReachGuide } from '@/components/ReachGuide/ReachGuide';
import { HotelMapAdmin } from '@/components/hotels/HotelMapAdmin';
import { VpnPreferences, useVpnReadiness, vpnStatusKey } from '@/components/vpn/VpnPreferences';
import { PROVIDER_METADATA, LOCAL_PROVIDERS, CLI_PROVIDERS } from '@/lib/scraper/provider-metadata';
import { isThemeId, DEFAULT_THEME, type ThemeId } from '@/lib/theme';
import styles from './page.module.css';
import { CliModelPicker } from '@/components/CliModelPicker/CliModelPicker';
import { orderedProviders, type ReasoningSelection } from '@/lib/scraper/cli-model-types';
import type { ApiResponse } from '@/lib/api-response';

interface Config {
  updatedAt: string;
  providerRevision: number;
  providerCredentials: Array<{ provider: string; fields: ProviderFieldStatus[]; error?: string }>;
  provider: string;
  model: string;
  enabled: boolean;
  scrapeInterval: number;
  communitySharing: boolean;
  communityRegistrationOpen: boolean;
  communityApiKey: string | null;
  customBaseUrl: string | null;
  publicBaseUrl: string | null;
  theme: ThemeId;
  defaultCurrency: string | null;
  defaultCountry: string | null;
  defaultSearchMethod: 'ai' | 'manual';
  vpnProvider: string | null;
  vpnCountries: string[];
  hasVpnActivationCode: boolean;
  expressVpnManaged: boolean;
  multiUserMode: boolean;
  isSelfHosted: boolean;
}

export default function SettingsPage() {
  const t = useTranslations('Settings');
  const [config, setConfig] = useState<Config | null>(null);
  const [provider, setProvider] = useState('anthropic');
  const [model, setModel] = useState('claude-haiku-4-5-20251001');
  const [customModel, setCustomModel] = useState('');
  const [reasoning, setReasoning] = useState<ReasoningSelection>(null);
  const [scrapeInterval, setScrapeInterval] = useState(3);
  const [credentialFields, setCredentialFields] = useState<ProviderFieldsPatch>({});
  const [resetCredentials, setResetCredentials] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [publicBaseUrl, setPublicBaseUrl] = useState('');
  const [reachSaving, setReachSaving] = useState(false);
  const [reachMessage, setReachMessage] = useState('');
  const [defaultCurrency, setDefaultCurrency] = useState('');
  const [defaultCountry, setDefaultCountry] = useState('');
  const [defaultSearchMethod, setDefaultSearchMethod] = useState<'ai' | 'manual'>('ai');
  const [vpnProvider, setVpnProvider] = useState('none');
  const [vpnCountries, setVpnCountries] = useState<string[]>([]);
  const [vpnActivationCode, setVpnActivationCode] = useState('');
  const [vpnCodeSaving, setVpnCodeSaving] = useState(false);
  const [editingVpnCode, setEditingVpnCode] = useState(false);
  const vpnInput = useRef<HTMLInputElement>(null);
  const [vpnPreferencesSaving, setVpnPreferencesSaving] = useState(false);
  const [vpnCodeMessage, setVpnCodeMessage] = useState('');
  const { status: vpnLive, refresh: refreshVpn } = useVpnReadiness();
  const [initialCheckFailed, setInitialCheckFailed] = useState(false);
  const [detectedProviders, setDetectedProviders] = useState<string[]>([]);
  const [configuringProvider, setConfiguringProvider] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [theme, setTheme] = useState<ThemeId>(DEFAULT_THEME);
  const [themeMessage, setThemeMessage] = useState('');
  const locale = useLocale();
  const router = useRouter();

  const changeLocale = (value: string) => {
    if (!isLocale(value)) return;
    document.cookie = `${LOCALE_COOKIE}=${value}; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  };

  const [localModels, setLocalModels] = useState<{ id: string; name: string; size: string }[]>([]);
  const [localModelsLoading, setLocalModelsLoading] = useState(false);
  const [localModelsError, setLocalModelsError] = useState('');

  const fetchLocalModels = useCallback((p: string) => {
    if (!LOCAL_PROVIDERS.has(p)) {
      setLocalModels([]);
      setLocalModelsError('');
      return;
    }
    setLocalModelsLoading(true);
    setLocalModelsError('');
    setLocalModels([]); // clear stale data to avoid showing old list during fetch
    fetch(`/api/admin/local-models?provider=${p}`)
      .then((r) => r.json())
      .then((d) => {
        if (d.ok) {
          setLocalModels(d.data);
        } else {
          setLocalModels([]);
          setLocalModelsError(d.error || t('extraction.fetchModelsFailed'));
        }
      })
      .catch(() => {
        setLocalModels([]);
        setLocalModelsError(t('extraction.couldNotConnect'));
      })
      .finally(() => setLocalModelsLoading(false));
  }, [t]);

  useEffect(() => {
    fetch('/api/admin/providers')
      .then((r) => r.json())
      .then((d) => { if (d.ok) setDetectedProviders(Object.entries(d.data as Record<string, { status: string }>).filter(([, value]) => ['ready', 'configured'].includes(value.status)).map(([key]) => key)); })
      .catch(() => {});

    void refreshVpn().then(result => setInitialCheckFailed(!result));

    fetch('/api/admin/config')
      .then((r) => r.json())
      .then((d) => {
        if (d.ok) {
          setConfig(d.data);
          setProvider(d.data.provider);
          setReasoning(d.data.reasoningEffort ?? null);
          setScrapeInterval(d.data.scrapeInterval);
          setPublicBaseUrl(d.data.publicBaseUrl || '');
          setTheme(isThemeId(d.data.theme) ? d.data.theme : DEFAULT_THEME);
          setDefaultCurrency(d.data.defaultCurrency || '');
          setDefaultCountry(d.data.defaultCountry || '');
          setDefaultSearchMethod(d.data.defaultSearchMethod === 'manual' ? 'manual' : 'ai');
          setVpnProvider(d.data.vpnProvider || 'none');
          setVpnCountries(d.data.vpnCountries || []);
          const pc = PROVIDER_METADATA[d.data.provider];
          const knownModel = pc?.models.find((m) => m.id === d.data.model);
          if (knownModel) {
            setModel(d.data.model);
            setCustomModel('');
          } else {
            setModel(pc?.models[0]?.id ?? '');
            setCustomModel(d.data.model);
          }
          fetchLocalModels(d.data.provider);
        }
      });
  }, [fetchLocalModels, refreshVpn]);

  // The #reach section renders only after config loads, so a /settings#reach
  // deep link (from the connect page) can't scroll to it on first paint. Scroll
  // once config is in.
  useEffect(() => {
    if (config && typeof window !== 'undefined' && window.location.hash === '#reach') {
      document.getElementById('reach')?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [config]);

  const providerConfig = PROVIDER_METADATA[provider];
  const models = providerConfig?.models ?? [];

  const handleProviderChange = (newProvider: string) => {
    setProvider(newProvider);
    setReasoning(null);
    setCustomModel('');
    setCredentialFields({});
    setResetCredentials(false);
    const newModels = PROVIDER_METADATA[newProvider]?.models ?? [];
    if (newModels.length > 0) {
      setModel(newModels[0]!.id);
    } else {
      setModel('');
    }
    fetchLocalModels(newProvider);
  };

  const effectiveModel = customModel.trim() || model || (localModels.length > 0 ? localModels[0]!.id : '');
  const canEditVpnCode = config?.hasVpnActivationCode && !config.expressVpnManaged;
  const requiresVpnSetup = vpnProvider === 'expressvpn' && !canEditVpnCode && !config?.expressVpnManaged;
  const configBusy = saving || verifying || vpnCodeSaving || vpnPreferencesSaving;

  useEffect(() => {
    if (editingVpnCode) vpnInput.current?.focus();
  }, [editingVpnCode]);

  async function saveVpnCode() {
    if (!config || !canEditVpnCode || !editingVpnCode || configBusy || !vpnActivationCode.trim()) return;
    setVpnCodeSaving(true);
    setVpnCodeMessage('');
    try {
      const res = await fetch('/api/admin/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vpnActivationCode: vpnActivationCode.trim(),
          vpnProvider: 'expressvpn',
          expectedUpdatedAt: config.updatedAt,
          expectedRevision: config.providerRevision,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw Error(data.error || t('vpn.saveFailed'));
      setConfig(data.data);
      setEditingVpnCode(false);
      setVpnActivationCode('');
      setVpnProvider('expressvpn');
      const checked = await refreshVpn();
      const ready = checked?.provider === 'expressvpn' && checked.ready && !checked.error;
      setVpnCodeMessage(t(ready ? 'vpn.configured' : 'vpn.savedReadinessFailed'));
    } catch (error) {
      setVpnCodeMessage(error instanceof Error ? error.message : t('vpn.saveFailed'));
    } finally {
      setVpnCodeSaving(false);
    }
  }

  async function patchPreferences(fields: Record<string, unknown>): Promise<ApiResponse<Config>> {
    if (configBusy) throw Error(t('extraction.saveFailed'));
    setSaving(true);
    try {
      const response = await fetch('/api/admin/config', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...fields, expectedUpdatedAt: config?.updatedAt, expectedRevision: config?.providerRevision }),
      });
      const result = await response.json() as ApiResponse<Config>;
      if (response.ok && result.ok) setConfig(result.data);
      return result;
    } finally { setSaving(false); }
  }

  const handleSave = async () => {
    if (saving || verifying || vpnCodeSaving || vpnPreferencesSaving) return;
    if (requiresVpnSetup) {
      setMessage(t('vpn.installerSetup'));
      return;
    }
    if (!effectiveModel) {
      setMessage(t('extraction.enterModelId'));
      return;
    }
    setMessage('');

    try {
      const data = await patchPreferences({
        provider,
        model: effectiveModel,
        reasoningEffort: reasoning,
        scrapeIntervalHours: scrapeInterval,
        credentials: credentialFields,
        resetCredentials,
        expectedUpdatedAt: config?.updatedAt,
        expectedRevision: config?.providerRevision,
        theme,
        defaultCurrency: defaultCurrency.trim().toUpperCase() || null,
        defaultCountry: defaultCountry.trim().toUpperCase() || null,
        defaultSearchMethod,
        vpnProvider: vpnProvider === 'none' ? null : vpnProvider,
        vpnCountries,
      });
      if (data.ok) {
        setCredentialFields({});
        setResetCredentials(false);
        setMessage(t('extraction.saved'));
        if (data.data.vpnProvider !== config?.vpnProvider) {
          void refreshVpn().then(result => setInitialCheckFailed(!result));
        }
        if (LOCAL_PROVIDERS.has(provider)) fetchLocalModels(provider);
      } else {
        setMessage(data.error || t('extraction.saveFailed'));
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : t('extraction.saveFailed')); }
  };

  if (!config) return null;
  const express = vpnLive?.provider === 'expressvpn' ? vpnLive : null;
  const expressStatus = express ? vpnStatusKey(express)
    : config.expressVpnManaged ? 'statusManaged'
    : canEditVpnCode ? 'statusCodeSaved' : 'statusNotSetUp';

  return (
    <div className={styles.root}>
      <div className={styles.content}>
        <div className={styles.header}>
          <Link href="/" className={styles.backLink} title={t('backToHome')}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M10 12L6 8l4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </Link>
          <h1 className={styles.title}>{t('title')}</h1>
        </div>

        <div className={styles.section}>
          <h2 className={styles.sectionTitle}>{t('appearance.title')}</h2>
          <p className={styles.toggleHint}>
            {t('appearance.hint')}
          </p>

          <ThemePicker
            value={theme}
            onSelect={async (id) => {
              if (saving || verifying || vpnCodeSaving || vpnPreferencesSaving) return;
              setTheme(id);
              setThemeMessage(t('appearance.saving'));
              try {
                const data = await patchPreferences({ theme: id });
                setThemeMessage(data.ok ? t('appearance.saved') : (data.error || t('appearance.saveThemeFailed')));
              } catch {
                setThemeMessage(t('appearance.saveThemeFailed'));
              }
            }}
          />

          {themeMessage && <span className={styles.message}>{themeMessage}</span>}

          <div className={styles.field}>
            <label className={styles.label} htmlFor="language-select">{t('appearance.language')}</label>
            <select
              id="language-select"
              className={styles.select}
              defaultValue={locale}
              onChange={(e) => changeLocale(e.target.value)}
            >
              {LOCALES.map((l) => (
                <option key={l} value={l}>{LOCALE_LABELS[l]}</option>
              ))}
            </select>
          </div>
        </div>

        {config.isSelfHosted && <HotelMapAdmin />}
        {config.isSelfHosted && (
          <div className={styles.section} id="reach">
            <h2 className={styles.sectionTitle}>{t('reach.title')}</h2>
            <p className={styles.toggleHint}>
              {t('reach.hint')}
            </p>
            <ReachGuide />
            <div className={styles.field}>
              <label className={styles.label} htmlFor="publicBaseUrl">{t('reach.publicUrl')}</label>
              <input
                id="publicBaseUrl"
                type="url"
                className={styles.input}
                placeholder="https://flights.yourdomain.org"
                value={publicBaseUrl}
                onChange={(e) => setPublicBaseUrl(e.target.value)}
              />
              <span className={styles.toggleHint}>
                {t('reach.publicUrlHint')}
              </span>
            </div>
            <div className={styles.reachActions}>
              <button
                type="button"
                className={styles.button}
                disabled={reachSaving || configBusy}
                onClick={async () => {
                  setReachSaving(true);
                  setReachMessage('');
                  try {
                    const data = await patchPreferences({ publicBaseUrl: publicBaseUrl.trim() || null });
                    setReachMessage(data.ok ? t('reach.saved') : (data.error || t('reach.saveFailed')));
                  } catch {
                    setReachMessage(t('reach.saveFailed'));
                  } finally {
                    setReachSaving(false);
                  }
                }}
              >
                {reachSaving ? t('reach.saving') : t('reach.saveUrl')}
              </button>
              <Link href="/connect" className={styles.secondaryLink}>{t('reach.phoneSetup')}</Link>
              {reachMessage && <span className={styles.message}>{reachMessage}</span>}
            </div>
          </div>
        )}

        <div className={styles.section}>
          <h2 className={styles.sectionTitle}>{t('extraction.title')}</h2>

          <div className={styles.field}>
            <label className={styles.label}>{t('extraction.provider')}</label>
            <div className={styles.providerGrid}>
              {orderedProviders(detectedProviders).map(([key, p]) => {
                const detected = detectedProviders.includes(key);
                const isCli = !!CLI_PROVIDERS[key];
                const isLocal = LOCAL_PROVIDERS.has(key);
                return (
                  <div key={key} className={styles.providerCardWrapper}>
                    <button
                      type="button"
                      className={`${styles.providerCard} ${provider === key ? styles.providerCardSelected : ''} ${!detected && !isLocal ? styles.providerCardUnavailable : ''}`}
                      onClick={() => {
                        handleProviderChange(key);
                        if (detected || !isCli) {
                          setConfiguringProvider(null);
                        } else {
                          setConfiguringProvider(configuringProvider === key ? null : key);
                        }
                      }}
                    >
                      <span className={styles.providerCardName}>{p.displayName}</span>
                      <span className={styles.providerCardStatus}>
                        {detected
                          ? isCli ? t('extraction.statusSubscription') : isLocal ? t('extraction.statusLocal') : t('extraction.statusReady')
                          : isCli ? t('extraction.statusSetUp') : isLocal ? t('extraction.statusLocal') : t('extraction.statusAddKey')}
                      </span>
                    </button>
                    {configuringProvider === key && !detected && (
                      <div className={styles.providerConfigure}>
                        <p className={styles.providerConfigHint}>
                          {key === 'claude-code'
                            ? t.rich('extraction.claudeCodeHint', { code: chunks => <code>{chunks}</code> })
                            : key === 'agy'
                              ? t.rich('extraction.agyHint', { code: chunks => <code>{chunks}</code> })
                              : t.rich('extraction.codexHint', { code: chunks => <code>{chunks}</code> })}
                        </p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {CLI_PROVIDERS[provider] ? <CliModelPicker key={provider} provider={provider} model={effectiveModel} reasoning={reasoning}
            onModelChange={value => { setModel(value); setCustomModel(''); }} onReasoningChange={setReasoning} /> : <div className={styles.field}>
            <label className={styles.label}>{t('extraction.model')}</label>
            {models.length > 0 && (
              <select
                className={styles.select}
                value={model}
                onChange={(e) => setModel(e.target.value)}
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.costPer1kInput === 0 ? t('extraction.freeCli') : t('extraction.costPer1kIn', { cost: m.costPer1kInput })})
                  </option>
                ))}
              </select>
            )}
            {models.length === 0 && localModels.length > 0 && (
              <select
                className={styles.select}
                value={customModel || localModels[0]!.id}
                onChange={(e) => setCustomModel(e.target.value)}
              >
                {localModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}{m.size ? ` (${m.size})` : ''}
                  </option>
                ))}
              </select>
            )}
            {models.length === 0 && localModelsLoading && (
              <span className={styles.modelHint}>{t('extraction.fetchingModels')}</span>
            )}
            {models.length === 0 && localModelsError && (
              <span className={styles.modelHintError}>{localModelsError}</span>
            )}
            {providerConfig?.allowCustomModel && (
              <input
                type="text"
                className={styles.input}
                placeholder={models.length === 0 && localModels.length === 0
                  ? t('extraction.modelIdPlaceholder')
                  : t('extraction.customModelPlaceholder')}
                value={customModel}
                onChange={(e) => setCustomModel(e.target.value)}
              />
            )}
          </div>}

          <ProviderCredentialFields provider={provider} fields={config?.providerCredentials?.find(item => item.provider === provider)?.fields}
            error={Boolean(config?.providerCredentials?.find(item => item.provider === provider)?.error)}
            patch={credentialFields} onChange={setCredentialFields} disabled={saving}
            reset={resetCredentials} onResetChange={setResetCredentials} />
          <InstanceVerification disabled={saving} onBusyChange={setVerifying} />

          <div className={styles.field}>
            <label className={styles.label}>{t('extraction.scrapeInterval')}</label>
            <select
              className={styles.select}
              value={scrapeInterval}
              onChange={(e) => setScrapeInterval(Number(e.target.value))}
            >
              {[1, 2, 3, 4, 6, 8, 12, 24].map((h) => (
                <option key={h} value={h}>{t('extraction.everyHours', { hours: h })}</option>
              ))}
            </select>
          </div>

          <div className={styles.field}>
            <label className={styles.label}>{t('extraction.defaultCurrency')}</label>
            <select
              className={styles.select}
              value={['', 'USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD', 'CHF', 'CNY', 'INR', 'MXN', 'BRL', 'KRW', 'SGD', 'HKD', 'SEK', 'NOK', 'DKK', 'NZD', 'THB', 'COP', 'ARS'].includes(defaultCurrency) ? defaultCurrency : '_custom'}
              onChange={(e) => setDefaultCurrency(e.target.value === '_custom' ? '' : e.target.value)}
            >
              <option value="">{t('extraction.autoDetect')}</option>
              <option value="USD">USD - US Dollar</option>
              <option value="EUR">EUR - Euro</option>
              <option value="GBP">GBP - British Pound</option>
              <option value="JPY">JPY - Japanese Yen</option>
              <option value="CAD">CAD - Canadian Dollar</option>
              <option value="AUD">AUD - Australian Dollar</option>
              <option value="CHF">CHF - Swiss Franc</option>
              <option value="CNY">CNY - Chinese Yuan</option>
              <option value="INR">INR - Indian Rupee</option>
              <option value="MXN">MXN - Mexican Peso</option>
              <option value="BRL">BRL - Brazilian Real</option>
              <option value="KRW">KRW - South Korean Won</option>
              <option value="SGD">SGD - Singapore Dollar</option>
              <option value="HKD">HKD - Hong Kong Dollar</option>
              <option value="SEK">SEK - Swedish Krona</option>
              <option value="NOK">NOK - Norwegian Krone</option>
              <option value="DKK">DKK - Danish Krone</option>
              <option value="NZD">NZD - New Zealand Dollar</option>
              <option value="THB">THB - Thai Baht</option>
              <option value="COP">COP - Colombian Peso</option>
              <option value="ARS">ARS - Argentine Peso</option>
              <option value="_custom">{t('extraction.otherCurrency')}</option>
            </select>
            {!['', 'USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD', 'CHF', 'CNY', 'INR', 'MXN', 'BRL', 'KRW', 'SGD', 'HKD', 'SEK', 'NOK', 'DKK', 'NZD', 'THB', 'COP', 'ARS'].includes(defaultCurrency) && (
              <input
                type="text"
                className={styles.input}
                placeholder={t('extraction.currencyCodePlaceholder')}
                value={defaultCurrency}
                onChange={(e) => setDefaultCurrency(e.target.value.toUpperCase())}
                maxLength={3}
              />
            )}
          </div>

          <div className={styles.field}>
            <label className={styles.label}>{t('extraction.defaultSearchMethod')}</label>
            <select
              className={styles.select}
              value={defaultSearchMethod}
              onChange={(e) => setDefaultSearchMethod(e.target.value as 'ai' | 'manual')}
            >
              <option value="ai">{t('extraction.searchMethodAi')}</option>
              <option value="manual">{t('extraction.searchMethodManual')}</option>
            </select>
            <span className={styles.toggleHint}>
              {t('extraction.searchMethodHint')}
            </span>
          </div>

          <div className={styles.actions}>
            <button className={styles.saveButton} onClick={handleSave} disabled={saving || verifying || vpnCodeSaving || vpnPreferencesSaving}>
              {saving ? t('extraction.saving') : t('extraction.save')}
            </button>
            {message && <span className={styles.message}>{message}</span>}
          </div>
        </div>

        <div className={styles.section}>
          <h2 className={styles.sectionTitle}>{t('vpn.title')}</h2>
          <p className={styles.toggleHint}>
            {t('vpn.hint')}
          </p>

          {initialCheckFailed && !vpnLive && <p role="status">{t('vpn.statusUnavailable')}</p>}
          <VpnPreferences provider={vpnProvider} countries={vpnCountries} revision={config} setupRequired={requiresVpnSetup}
            onProviderChange={setVpnProvider} onCountriesChange={setVpnCountries} status={vpnLive} refresh={refreshVpn}
            disabled={saving || vpnCodeSaving || verifying} onBusyChange={setVpnPreferencesSaving}
            onSaved={saved => { setConfig(current => current ? { ...current, ...saved } : current); setVpnProvider(saved.vpnProvider || 'none'); setVpnCountries(saved.vpnCountries); }} />

          <div className={styles.vpnProviderGrid}>
            <button
              type="button"
              className={`${styles.vpnCard} ${vpnProvider === 'expressvpn' ? styles.vpnCardActive : ''}`}
              aria-pressed={vpnProvider === 'expressvpn'}
              disabled={configBusy}
              onClick={() => {
                setVpnProvider('expressvpn');
                vpnInput.current?.focus();
              }}
            >
              <div className={styles.vpnCardHeader}>
                <span className={styles.vpnCardName}>ExpressVPN</span>
                <span className={express?.ready ? styles.vpnCardStatusReady : expressStatus === 'statusNotSetUp' ? styles.vpnCardStatusOff : styles.vpnCardStatusWarn}>
                  {t(`vpn.${expressStatus}`)}
                </span>
              </div>
              <span className={styles.vpnCardDesc}>{t('vpn.expressVpnDesc')}</span>
            </button>

            <div className={styles.vpnCardDisabled}>
              <div className={styles.vpnCardHeader}>
                <span className={styles.vpnCardName}>NordVPN</span>
                <span className={styles.vpnCardStatusOff}>{t('vpn.unavailable')}</span>
              </div>
              <span className={styles.vpnCardDesc}>{t('vpn.nordVpnDesc')}</span>
            </div>

            <button type="button" className={`${styles.vpnCard} ${vpnProvider === 'mullvad' ? styles.vpnCardActive : ''}`} aria-pressed={vpnProvider === 'mullvad'} disabled={configBusy} onClick={() => setVpnProvider('mullvad')}>
              <div className={styles.vpnCardHeader}>
                <span className={styles.vpnCardName}>Mullvad</span>
                <span className={vpnLive?.provider === 'mullvad' && vpnLive.ready ? styles.vpnCardStatusReady : styles.vpnCardStatusOff}>
                  {vpnLive?.provider === 'mullvad' ? t(`vpn.${vpnStatusKey(vpnLive)}`) : t('vpn.statusNotSetUp')}
                </span>
              </div>
              <span className={styles.vpnCardDesc}>{t('vpn.mullvadDesc')}</span>
            </button>

            <div className={styles.vpnCardDisabled}>
              <div className={styles.vpnCardHeader}>
                <span className={styles.vpnCardName}>{t('vpn.customProxy')}</span>
                <span className={styles.vpnCardStatusOff}>{t('vpn.comingSoon')}</span>
              </div>
              <span className={styles.vpnCardDesc}>{t('vpn.customProxyDesc')}</span>
            </div>
          </div>

          {canEditVpnCode ? (
            <div className={styles.vpnActivation}>
              <div className={styles.vpnCodeHeader}>
                <label className={styles.label} htmlFor={editingVpnCode ? 'vpn-activation-input' : undefined}>
                  {t('vpn.activationCode')}
                </label>
                <span className={styles.vpnCodeSaved}>{t('vpn.codeSavedSuffix')}</span>
                <button
                  type="button"
                  className={styles.vpnCodeChange}
                  aria-expanded={editingVpnCode}
                  disabled={configBusy}
                  onClick={(event) => {
                    setVpnActivationCode('');
                    setVpnCodeMessage('');
                    setEditingVpnCode(!editingVpnCode);
                    if (editingVpnCode) event.currentTarget.focus();
                  }}
                >
                  {t(editingVpnCode ? 'vpn.cancel' : 'vpn.change')}
                </button>
              </div>
              {editingVpnCode && (
                <>
                  <div className={styles.vpnCodeRow}>
                    <input
                      ref={vpnInput}
                      id="vpn-activation-input"
                      type="password"
                      autoComplete="new-password"
                      className={styles.input}
                      placeholder={t('vpn.activationCodePlaceholder')}
                      value={vpnActivationCode}
                      disabled={configBusy}
                      onChange={(event) => setVpnActivationCode(event.target.value)}
                    />
                    <a
                      href="https://www.expressvpn.com/setup"
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.vpnGetCode}
                      title={t('vpn.getCodeTitle')}
                    >
                      {t('vpn.getCode')}
                    </a>
                  </div>
                  <div className={styles.vpnSteps}>
                    <div className={styles.vpnStep}>
                      <span className={styles.vpnStepNum}>1</span>
                      <span>{t.rich('vpn.step1', { link: (chunks) => <a href="https://www.expressvpn.com/setup" target="_blank" rel="noopener noreferrer">{chunks}</a> })}</span>
                    </div>
                    <div className={styles.vpnStep}>
                      <span className={styles.vpnStepNum}>2</span>
                      <span>{t('vpn.step2')}</span>
                    </div>
                  </div>
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className={styles.saveButton}
                      disabled={configBusy || !vpnActivationCode.trim()}
                      onClick={saveVpnCode}
                    >
                      {vpnCodeSaving ? t('vpn.saving') : t('vpn.updateCode')}
                    </button>
                  </div>
                </>
              )}
              {vpnCodeMessage && <span className={styles.message} role="status">{vpnCodeMessage}</span>}
            </div>
          ) : vpnProvider === 'expressvpn' && config.expressVpnManaged && (
            <p className={styles.toggleHint}>{t('vpn.containerSetup')}</p>
          )}

          <div className={styles.vpnStealthInfo}>
            <h3 className={styles.vpnStealthTitle}>{t('vpn.stealthTitle')}</h3>
            <p className={styles.toggleHint}>
              {t('vpn.stealthHint')}
            </p>
            <ul className={styles.vpnStealthList}>
              <li>{t('vpn.stealthIp')}</li>
              <li>{t('vpn.stealthTimezone')}</li>
              <li>{t('vpn.stealthAcceptLanguage')}</li>
              <li>{t('vpn.stealthGeolocation')}</li>
              <li>{t.rich('vpn.stealthGlParam', { code: (chunks) => <code>{chunks}</code> })}</li>
              <li>{t('vpn.stealthWebrtc')}</li>
              <li>{t('vpn.stealthDns')}</li>
              <li>{t('vpn.stealthCanvas')}</li>
              <li>{t('vpn.stealthAudio')}</li>
              <li>{t('vpn.stealthScreen')}</li>
              <li>{t('vpn.stealthExitCountry')}</li>
            </ul>
          </div>
        </div>

        <div className={styles.section}>
          <h2 className={styles.sectionTitle}>{t('community.title')}</h2>

          <p className={styles.toggleHint}>
            {t('community.hint')}
          </p>

          <div className={styles.toggleRow}>
            <button
              type="button"
              className={`${styles.toggle} ${config.communitySharing ? styles.toggleOn : ''}`}
              disabled={saving || verifying || vpnCodeSaving || vpnPreferencesSaving}
              onClick={async () => {
                const newValue = !config.communitySharing;
                try { const result = await patchPreferences({ communitySharing: newValue }); if (!result.ok) setMessage(result.error); }
                catch (error) { setMessage(error instanceof Error ? error.message : t('extraction.saveFailed')); }
              }}
            >
              <span className={styles.toggleKnob} />
            </button>
            <div>
              <span className={styles.toggleLabel}>
                {config.communitySharing ? t('community.sharingEnabled') : t('community.sharingDisabled')}
              </span>
              <p className={styles.toggleHint}>
                {t('community.contributeHint')}
              </p>
            </div>
          </div>

          {/* Hub side: only the hosted flight-finder.org instance accepts
              registrations, so hide this on self-hosted. */}
          {!config.isSelfHosted && (
            <div className={styles.toggleRow}>
              <button
                type="button"
                className={`${styles.toggle} ${config.communityRegistrationOpen ? styles.toggleOn : ''}`}
                disabled={saving || verifying || vpnCodeSaving || vpnPreferencesSaving}
                onClick={async () => {
                  const newValue = !config.communityRegistrationOpen;
                  try { const result = await patchPreferences({ communityRegistrationOpen: newValue }); if (!result.ok) setMessage(result.error); }
                  catch (error) { setMessage(error instanceof Error ? error.message : t('extraction.saveFailed')); }
                }}
              >
                <span className={styles.toggleKnob} />
              </button>
              <div>
                <span className={styles.toggleLabel}>
                  {config.communityRegistrationOpen ? t('community.hubAccepting') : t('community.hubClosed')}
                </span>
                <p className={styles.toggleHint}>
                  {t('community.hubHint')}
                </p>
              </div>
            </div>
          )}

          {config.communityApiKey && (
            <div className={styles.field}>
              <label className={styles.label}>{t('community.apiKey')}</label>
              <code className={styles.code}>
                {config.communityApiKey.slice(0, 8)}...{config.communityApiKey.slice(-4)}
              </code>
            </div>
          )}
        </div>

        {config.isSelfHosted && (
          <MultiUserSection
            enabled={config.multiUserMode}
            onEnabled={(backfillCount) => {
              setConfig({ ...config, multiUserMode: true });
              if (typeof window !== 'undefined') {
                window.localStorage.setItem('ft-backfill-count', String(backfillCount));
                window.localStorage.removeItem('ft-backfill-banner-dismissed');
              }
            }}
          />
        )}
      </div>
    </div>
  );
}

interface MultiUserSectionProps {
  enabled: boolean;
  onEnabled: (backfillCount: number) => void;
}

function MultiUserSection({ enabled, onEnabled }: MultiUserSectionProps) {
  const t = useTranslations('Settings');
  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (enabled) {
    return (
      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>{t('multiUser.title')}</h2>
        <p className={styles.toggleHint}>
          {t('multiUser.enabledHint')}
        </p>
        <Link href="/admin/users" className={styles.link}>
          {t('multiUser.manageUsers')}
        </Link>
      </div>
    );
  }

  const handleEnable = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);

    const res = await fetch('/api/admin/multi-user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });

    const data = await res.json();
    setSubmitting(false);

    if (!data.ok) {
      setError(data.error || t('multiUser.enableFailed'));
      return;
    }

    onEnabled(data.data.backfillCount);
    setShowForm(false);
  };

  return (
    <div className={styles.section}>
      <h2 className={styles.sectionTitle}>{t('multiUser.title')}</h2>

      <div className={styles.toggleRow}>
        <button
          type="button"
          className={`${styles.toggle} ${showForm ? styles.toggleOn : ''}`}
          onClick={() => setShowForm((v) => !v)}
        >
          <span className={styles.toggleKnob} />
        </button>
        <div>
          <span className={styles.toggleLabel}>
            {showForm ? t('multiUser.enabling') : t('multiUser.disabled')}
          </span>
          <p className={styles.toggleHint}>
            {t('multiUser.toggleHint')}
          </p>
        </div>
      </div>

      {showForm && (
        <form className={styles.fields} onSubmit={handleEnable}>
          {error && <p className={styles.error}>{error}</p>}
          <button
            type="submit"
            className={styles.saveButton}
            disabled={submitting}
          >
            {submitting ? t('multiUser.enablingButton') : t('multiUser.enableButton')}
          </button>
        </form>
      )}
    </div>
  );
}
