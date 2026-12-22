import { Tiktoken } from 'js-tiktoken/lite';
import cl100kBase from 'js-tiktoken/ranks/cl100k_base';
import type { Message, Settings } from './types';

/**
 * Token estimation — Phase 1 scope.
 *
 * Phase 1 only needs `tokens_est` for chat metadata and the registry. The
 * estimator is approximate: DeepSeek does not publish a browser tokenizer, so
 * we use js-tiktoken's `cl100k_base` encoding and mark every UI value with "≈".
 * No network calls are involved: the rank table is bundled with the extension.
 *
 * TODO(Fase 2):
 * - `computeBudget(settings)` = context_max_tokens * (1 - reserve_ratio).
 * - Truncation algorithm prioritizing the most recent messages.
 * - `[summary]` heuristic (title + first/last N messages).
 * - Context text formatter with `[user]`, `[assistant]`, `[summary]` labels and
 *   the truncation notice.
 */

let encoder: Tiktoken | undefined;

function getEncoder(): Tiktoken {
  if (!encoder) {
    // `lite` + an explicit rank table bundles only cl100k_base (~1 MB) instead
    // of every encoding shipped by the default entry point (~5.6 MB).
    encoder = new Tiktoken(cl100kBase);
  }
  return encoder;
}

/** Approximate token count of a plain string. */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  return getEncoder().encode(text).length;
}

/**
 * Approximate tokens for one message, including a small framing overhead for
 * the role label and separators (roughly 4 tokens per message).
 */
export function estimateMessageTokens(message: Pick<Message, 'role' | 'text'>): number {
  return estimateTextTokens(message.role) + estimateTextTokens(message.text) + 4;
}

/** Approximate token count for a list of messages. */
export function estimateChatTokens(messages: ReadonlyArray<Pick<Message, 'role' | 'text'>>): number {
  let total = 0;
  for (const message of messages) {
    total += estimateMessageTokens(message);
  }
  return total;
}

/**
 * Useful token budget for context. Phase 1 exposes the formula for settings
 * consistency checks, but Phase 2 is responsible for truncating to it.
 *
 * TODO(Fase 2): use this budget in the HUD before injecting context.
 */
export function computeUsefulTokenBudget(settings: Pick<Settings, 'context_max_tokens' | 'reserve_ratio'>): number {
  const usableRatio = Math.max(0, Math.min(1, 1 - settings.reserve_ratio));
  return Math.floor(settings.context_max_tokens * usableRatio);
}
