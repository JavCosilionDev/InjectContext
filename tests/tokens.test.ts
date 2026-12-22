import { describe, expect, it } from 'vitest';
import {
  computeUsefulTokenBudget,
  estimateChatTokens,
  estimateMessageTokens,
  estimateTextTokens,
} from '../src/lib/tokens';

describe('tokens', () => {
  it('estimates text tokens approximately and monotonically', () => {
    expect(estimateTextTokens('')).toBe(0);
    const short = estimateTextTokens('Hello world');
    const long = estimateTextTokens('Hello world '.repeat(40));
    expect(short).toBeGreaterThan(0);
    expect(long).toBeGreaterThan(short);
  });

  it('adds framing overhead per message', () => {
    const text = 'Hola';
    expect(estimateMessageTokens({ role: 'user', text })).toBeGreaterThan(
      estimateTextTokens(text),
    );
  });

  it('sums message tokens for a chat', () => {
    const messages = [
      { role: 'user', text: '¿Qué es InjectContext?' },
      { role: 'assistant', text: 'Una extensión de Chrome que guarda chats localmente.' },
    ] as const;
    const total = estimateChatTokens(messages);
    const [first, second] = messages;
    expect(total).toBeGreaterThan(estimateMessageTokens(first));
    expect(total).toBe(
      estimateMessageTokens(first) + estimateMessageTokens(second),
    );
  });

  it('computes the useful token budget from defaults (64000 * (1 - 0.30))', () => {
    expect(
      computeUsefulTokenBudget({ context_max_tokens: 64_000, reserve_ratio: 0.3 }),
    ).toBe(44_800);
    expect(computeUsefulTokenBudget({ context_max_tokens: 1000, reserve_ratio: 0 })).toBe(
      1000,
    );
    expect(computeUsefulTokenBudget({ context_max_tokens: 1000, reserve_ratio: 2 })).toBe(0);
  });
});
