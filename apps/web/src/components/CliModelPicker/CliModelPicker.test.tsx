/** @vitest-environment jsdom */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CliModelPicker } from './CliModelPicker';

const fetchMock = vi.fn();
const props = { provider: 'codex', model: 'gpt-5.6-luna', reasoning: null, onModelChange: vi.fn(), onReasoningChange: vi.fn() };
const catalog = { version: '0.177.4', source: 'live', models: [{ id: 'gpt-5.6-luna', name: 'GPT-5.6 Luna', isDefault: true, defaultReasoningEffort: 'medium', reasoningEfforts: ['low', 'medium'] }] };
const agyCatalog = { version: '1.5.30', source: 'live', models: [{ id: 'gemini-4-neon-medium', name: 'Gemini 4 Neon (Medium)', isDefault: true, defaultReasoningEffort: null, reasoningEfforts: [] }] };
const reply = (data: unknown, ok = true) => Promise.resolve({ ok, json: async () => ok ? { ok, data } : { ok, error: data } });
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockImplementation((url: string) => reply(url.includes('provider=agy') ? agyCatalog : catalog));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('preserves the selected model while discovering available choices', async () => {
  render(<CliModelPicker {...props} />);
  await screen.findByRole('option', { name: 'GPT-5.6 Luna' });
  expect(screen.getByLabelText('Model')).toHaveValue('gpt-5.6-luna');
  expect(screen.getByLabelText('Thinking effort')).toHaveValue('');
  expect(screen.getByText(/CLI binaries and logins stay on the host/)).toBeVisible();
});

it('retains an unavailable saved model instead of substituting another', async () => {
  render(<CliModelPicker {...props} model="removed-model" />);
  await screen.findByText(/saved model is not in the current catalog/);
  expect(screen.getByLabelText('Model')).toHaveValue('removed-model');
  expect(screen.getByRole('button', { name: 'Test selection' })).toBeDisabled();
});

it('discovers Antigravity models without rendering a Codex-only effort selector', async () => {
  render(<CliModelPicker {...props} provider="agy" model="gemini-4-neon-medium" />);
  await screen.findByRole('option', { name: 'Gemini 4 Neon (Medium)' });
  expect(screen.getByLabelText('Model')).toHaveValue('gemini-4-neon-medium');
  expect(screen.queryByLabelText('Thinking effort')).not.toBeInTheDocument();
});

it('rechecks host CLI models when requested', async () => {
  render(<CliModelPicker {...props} />);
  await screen.findByRole('option', { name: 'GPT-5.6 Luna' });
  fireEvent.click(screen.getByRole('button', { name: 'Recheck CLI' }));
  await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).includes('refresh=true'))).toBe(true));
});
