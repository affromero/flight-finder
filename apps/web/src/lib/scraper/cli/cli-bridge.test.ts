import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startCliBridgeServer, type CliBridgeServer } from 'thesidedoor-core/runtime/cli-bridge';
import { EXTRACTION_PROVIDERS } from '../ai-registry';
import { discoverCliModels, probeCli } from '../cli-models';

const TEST_TOKEN = 'flight-finder-bridge-test-secret-0123456789';

function writeExecutable(pathname: string, body: string) {
  writeFileSync(pathname, `#!${process.execPath}\n${body}\n`, { mode: 0o755 });
}

describe('Sidedoor Host CLI Bridge and Antigravity (agy) extraction', () => {
  let dir = '';
  let server: CliBridgeServer | null = null;
  let socketPath = '';

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'ff-bridge-'));
    const binDir = join(dir, 'bin');
    const homeDir = join(dir, 'home');
    socketPath = join(dir, 'cli-bridge.sock');
    const { mkdirSync } = await import('node:fs');
    mkdirSync(binDir, { recursive: true });
    mkdirSync(join(homeDir, '.claude'), { recursive: true });
    mkdirSync(join(homeDir, '.codex'), { recursive: true });
    writeFileSync(
      join(homeDir, '.claude', '.credentials.json'),
      JSON.stringify({ claudeAiOauth: { accessToken: 'test-token', expiresAt: Date.now() + 3_600_000 } }),
    );
    writeFileSync(
      join(homeDir, '.codex', 'auth.json'),
      JSON.stringify({ tokens: { access_token: 'test-codex-token', account_id: 'acct-1' } }),
    );

    writeExecutable(
      join(binDir, 'claude'),
      `
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('2.1.283 (Claude Code)'); process.exit(0); }
if (args[0] === 'auth' && args[1] === 'status') {
  console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max', email: 'test@example.com' }));
  process.exit(0);
}
process.stdin.resume();
process.stdin.on('end', () => {
  console.log(JSON.stringify({
    type: 'result',
    subtype: 'success',
    result: '{"result":[{"airline":"Delta","price":412}]}',
    usage: { input_tokens: 18, output_tokens: 9, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
  }));
});
`,
    );

    writeExecutable(
      join(binDir, 'codex'),
      `
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('codex-cli 0.177.4'); process.exit(0); }
if (args[0] === 'login' && args[1] === 'status') { console.log('Logged in using ChatGPT'); process.exit(0); }
if (args[0] === 'app-server') {
  let buf = '';
  process.stdin.on('data', chunk => {
    buf += chunk.toString();
    let idx;
    while ((idx = buf.indexOf('\\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id === 0) process.stdout.write(JSON.stringify({ id: 0, result: {} }) + '\\n');
      else if (msg.method === 'model/list') {
        process.stdout.write(JSON.stringify({
          id: msg.id,
          result: {
            data: [{
              model: 'gpt-5.6-codex',
              displayName: 'GPT-5.6 Codex',
              isDefault: true,
              defaultReasoningEffort: 'medium',
              supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }]
            }],
            nextCursor: null
          }
        }) + '\\n');
      }
    }
  });
  return;
}
process.stdin.resume();
process.stdin.on('end', () => {
  const outIdx = args.indexOf('-o');
  const reply = '{"result":[{"airline":"United","price":505}]}';
  if (outIdx >= 0 && args[outIdx + 1]) fs.writeFileSync(args[outIdx + 1], reply);
  console.log(JSON.stringify({ type: 'item.completed', item: { id: 'a', type: 'agent_message', text: reply } }));
  console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 21, cached_input_tokens: 0, output_tokens: 11 } }));
});
`,
    );

    writeExecutable(
      join(binDir, 'agy'),
      `
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('agy 1.5.30'); process.exit(0); }
if (args[0] === 'login' && args[1] === '--status') { console.log('Logged in as test@example.com'); process.exit(0); }
if (args[0] === 'models') {
  console.log('gemini-4-neon-medium\\tGemini 4 Neon (Medium)\\ngemini-4-neon-high\\tGemini 4 Neon (High)');
  process.exit(0);
}
if (args[0] === 'conversations' && args[1] === 'clean') { process.exit(0); }
process.stdin.resume();
process.stdin.on('end', () => {
  const reply = '{"result":[{"airline":"ANA","price":789}]}';
  console.log(JSON.stringify({ event: 'init', init: { conversation_id: 'conv-ff-1', permission_mode: 'request-review' } }));
  console.log(JSON.stringify({ event: 'step_update', step_update: { step_index: 0, step_type: 'agent_response', text_delta: reply, state: 'DONE' } }));
  console.log(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: reply, usage: { input_tokens: 30, output_tokens: 12 } } }));
});
`,
    );

    server = await startCliBridgeServer({
      listen: { socketPath },
      token: TEST_TOKEN,
      env: { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ''}`, HOME: homeDir },
      commands: {
        'claude-code': join(binDir, 'claude'),
        codex: join(binDir, 'codex'),
        agy: join(binDir, 'agy'),
      },
    });
    vi.stubEnv('SIDEDOOR_CLI_BRIDGE_SOCKET', socketPath);
    vi.stubEnv('SIDEDOOR_CLI_BRIDGE_TOKEN', TEST_TOKEN);
    // Empty PATH proves execution travels through the host bridge rather than local binaries.
    vi.stubEnv('PATH', '');
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    if (server) {
      await server.close();
      server = null;
    }
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('probes, discovers models, and extracts via claude-code, codex, and agy over the host bridge', async () => {
    await expect(probeCli('claude-code')).resolves.toEqual({ version: '2.1.283', authenticated: true });
    await expect(probeCli('codex')).resolves.toEqual({ version: '0.177.4', authenticated: true });
    await expect(probeCli('agy')).resolves.toEqual({ version: '1.5.30', authenticated: true });

    const codexCatalog = await discoverCliModels('codex', true);
    expect(codexCatalog).toMatchObject({
      source: 'live',
      version: '0.177.4',
      models: [{ id: 'gpt-5.6-codex', defaultReasoningEffort: 'medium', reasoningEfforts: ['low', 'medium'] }],
    });

    const agyCatalog = await discoverCliModels('agy', true);
    expect(agyCatalog.source).toBe('live');
    expect(agyCatalog.version).toBe('1.5.30');
    expect(agyCatalog.models.map(m => m.id)).toEqual(['gemini-4-neon-medium', 'gemini-4-neon-high']);

    const claudeResult = await EXTRACTION_PROVIDERS['claude-code']!.extract('', 'sonnet', 'Extract flights', 'Delta $412');
    expect(claudeResult.content).toBe('{"result":[{"airline":"Delta","price":412}]}');
    expect(claudeResult.usage).toMatchObject({ inputTokens: 18, outputTokens: 9 });

    const codexResult = await EXTRACTION_PROVIDERS.codex!.extract('', 'gpt-5.6-codex', 'Extract flights', 'United $505', { reasoningEffort: 'low' });
    expect(codexResult.content).toBe('{"result":[{"airline":"United","price":505}]}');
    expect(codexResult.usage).toMatchObject({ inputTokens: 21, outputTokens: 11 });

    const agyResult = await EXTRACTION_PROVIDERS.agy!.extract('', 'gemini-4-neon-medium', 'Extract flights', 'ANA $789');
    expect(agyResult.content).toBe('{"result":[{"airline":"ANA","price":789}]}');
    expect(agyResult.usage).toMatchObject({ inputTokens: 30, outputTokens: 12 });
  });

  it('fails closed when the configured host bridge rejects authentication', async () => {
    vi.stubEnv('SIDEDOOR_CLI_BRIDGE_TOKEN', 'wrong-token-value-1234567890');
    await expect(probeCli('agy')).rejects.toThrow(/unauthorized|token|bridge|401/i);
    await expect(
      EXTRACTION_PROVIDERS.agy!.extract('', 'gemini-4-neon-medium', 'Extract', 'Test'),
    ).rejects.toThrow(/unauthorized|token|bridge|401/i);
  });
});
