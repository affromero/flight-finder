import {
  CliBridgeError,
  LocalCliExecutor,
} from 'thesidedoor-core/runtime/cli-bridge';
import { GenerationUsageError } from 'thesidedoor-core/ai/usage';
import type { TokenUsage } from 'thesidedoor-core/ai';
import type { ExtractOptions, ExtractionResult } from '../ai-registry';
import { executeViaCliBridge, isCliBridgeConfigured } from './cli-bridge';
import { cliEnvironment } from '../cli-environment';

export async function extractAgy(
  model: string,
  systemPrompt: string,
  userPrompt: string,
  options?: ExtractOptions,
): Promise<ExtractionResult> {
  options?.signal?.throwIfAborted();
  const maxAnswerBytes = options?.signal ? 64_000 : undefined;
  const request = {
    provider: 'agy' as const,
    ...(model && model !== 'agy' ? { model } : {}),
    systemPrompt,
    prompt: userPrompt,
    streaming: false,
    timeoutMs: 240_000,
    ...(options?.signal ? { maxOutputBytes: 16 * 1024 * 1024 } : {}),
  };

  if (isCliBridgeConfigured()) {
    return executeViaCliBridge(request, {
      signal: options?.signal,
      maxAnswerBytes,
    });
  }

  const executor = new LocalCliExecutor({
    env: cliEnvironment('agy'),
    allowedProviders: ['agy'],
    allowWebSearch: false,
  });
  let text = '';
  let finalText: string | null = null;
  let answerBytes = 0;
  let usage: TokenUsage | undefined;
  let failure = '';
  try {
    for await (const event of executor.exec(request, options?.signal)) {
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
        if (maxAnswerBytes && answerBytes > maxAnswerBytes) {
          throw new Error('Inference output exceeded the allowed size');
        }
        text += event.text;
        continue;
      }
      if (event.type === 'done') {
        if (event.usage) usage = event.usage;
        if (!event.ok) {
          const message = event.error || failure || 'agy CLI execution failed';
          if (event.code === 'start_failed') {
            throw new Error(
              'agy CLI not found. Install Antigravity CLI on the host or configure the Sidedoor Host CLI Bridge.',
            );
          }
          throw new CliBridgeError(event.code ?? 'exit_failed', message, {
            exitCode: event.exitCode,
          });
        }
        finalText = event.finalText;
      }
    }
    const content = (finalText ?? text).trim();
    if (maxAnswerBytes && Buffer.byteLength(content) > maxAnswerBytes) {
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
    if (error instanceof CliBridgeError && error.code === 'start_failed') {
      reported = new Error(
        'agy CLI not found. Install Antigravity CLI on the host or configure the Sidedoor Host CLI Bridge.',
        { cause: error },
      );
    }
    if (usage) {
      throw new GenerationUsageError(
        reported instanceof Error ? reported.message : 'Antigravity execution failed',
        usage,
        { cause: reported },
      );
    }
    throw reported;
  }
}
