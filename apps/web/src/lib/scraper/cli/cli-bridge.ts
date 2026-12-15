import { createHash } from 'node:crypto';
import {
  CLI_BRIDGE_PROVIDERS,
  CLI_EFFORT_LEVELS,
  CliBridgeClient,
  CliBridgeError,
  resolveCliBridgeConfig,
  type CliBridgeProvider,
  type CliEffortLevel,
  type CliExecRequest,
} from 'thesidedoor-core/runtime/cli-bridge';
import { GenerationUsageError } from 'thesidedoor-core/ai/usage';
import type { TokenUsage } from 'thesidedoor-core/ai';
import type { ExtractionResult } from '../ai-registry';

export function isCliBridgeProvider(value: unknown): value is CliBridgeProvider {
  return typeof value === 'string' && (CLI_BRIDGE_PROVIDERS as readonly string[]).includes(value);
}

export function isCliBridgeConfigured(): boolean {
  return Boolean(
    process.env.SIDEDOOR_CLI_BRIDGE_SOCKET?.trim() ||
    process.env.SIDEDOOR_CLI_BRIDGE_URL?.trim(),
  );
}

export function getCliBridgeClient(): CliBridgeClient | null {
  const config = resolveCliBridgeConfig(process.env);
  if (!config) return null;
  return new CliBridgeClient(config);
}

export function cliBridgeCacheKey(): string {
  const socket = process.env.SIDEDOOR_CLI_BRIDGE_SOCKET?.trim() ?? '';
  const url = process.env.SIDEDOOR_CLI_BRIDGE_URL?.trim() ?? '';
  const token = process.env.SIDEDOOR_CLI_BRIDGE_TOKEN?.trim() ?? '';
  const tokenFile = process.env.SIDEDOOR_CLI_BRIDGE_TOKEN_FILE?.trim() ?? '';
  if (!socket && !url) return 'local';
  return createHash('sha256')
    .update(JSON.stringify({ socket, url, token, tokenFile }))
    .digest('hex')
    .slice(0, 16);
}

export function toBridgeEffort(effort: string | null | undefined): CliEffortLevel | undefined {
  if (!effort || effort === 'default') return undefined;
  return (CLI_EFFORT_LEVELS as readonly string[]).includes(effort)
    ? (effort as CliEffortLevel)
    : undefined;
}

export async function executeViaCliBridge(
  request: CliExecRequest,
  options?: { signal?: AbortSignal; maxAnswerBytes?: number },
): Promise<ExtractionResult> {
  options?.signal?.throwIfAborted();
  const client = getCliBridgeClient();
  if (!client) {
    throw new CliBridgeError(
      'unavailable',
      'Sidedoor Host CLI Bridge is configured without a valid endpoint or token.',
    );
  }
  let text = '';
  let finalText: string | null = null;
  let answerBytes = 0;
  let usage: TokenUsage | undefined;
  let failure = '';
  try {
    for await (const event of client.streamExec(request, options?.signal)) {
      if (event.type === 'usage') {
        usage = event.usage;
        continue;
      }
      if (event.type === 'failure') {
        failure = (failure ? `${failure}\n` : '') + event.message;
        continue;
      }
      if (event.type === 'text') {
        answerBytes += Buffer.byteLength(event.text);
        if (options?.maxAnswerBytes && answerBytes > options.maxAnswerBytes) {
          throw new Error('Inference output exceeded the allowed size');
        }
        text += event.text;
        continue;
      }
      if (event.type === 'done') {
        if (event.usage) usage = event.usage;
        if (!event.ok) {
          const message = event.error || failure || `${request.provider} CLI bridge execution failed`;
          throw new CliBridgeError(event.code ?? 'exit_failed', message, {
            exitCode: event.exitCode,
          });
        }
        finalText = event.finalText;
      }
    }
    const content = (finalText ?? text).trim();
    if (options?.maxAnswerBytes && Buffer.byteLength(content) > options.maxAnswerBytes) {
      throw new Error('Inference output exceeded the allowed size');
    }
    options?.signal?.throwIfAborted();
    return {
      content,
      usage: usage ?? { inputTokens: null, outputTokens: null },
    };
  } catch (error) {
    let reported: unknown = error;
    if (error instanceof CliBridgeError && error.code === 'output_limit') {
      reported = new Error('Inference output exceeded the allowed size', { cause: error });
    }
    if (usage) {
      throw new GenerationUsageError(
        reported instanceof Error ? reported.message : `${request.provider} execution failed`,
        usage,
        { cause: reported },
      );
    }
    throw reported;
  }
}
