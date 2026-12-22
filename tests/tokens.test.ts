import { describe, expect, it } from 'vitest';
import type { Message } from '../src/lib/types';
import {
  CONTEXT_INSTRUCTIONS,
  CONTEXT_MAX_CHARS,
  buildContext,
  buildContextTitle,
  buildSummary,
  computeMessageCharBudget,
  computeUsefulTokenBudget,
  estimateChatTokens,
  estimateMessageTokens,
  estimateTextTokens,
  estimateTokens,
  formatCompactTokens,
  formatContextForInjection,
  formatEstimatedTokens,
  percentageToPercent,
  sanitizeForContext,
} from '../src/lib/tokens';

function message(role: Message['role'], text: string, index = 0): Message {
  return { role, text, create_time: 1_766_300_000_000 + index * 1000 };
}

function conversation(count: number, body = 'contenido de prueba'): Message[] {
  const result: Message[] = [];
  for (let index = 0; index < count; index += 1) {
    result.push(message(index % 2 === 0 ? 'user' : 'assistant', `${body} #${index}`, index));
  }
  return result;
}

const PAIR: Message[] = [
  message('user', '¿Qué es InjectContext?', 0),
  message('assistant', 'Una extensión de Chrome que guarda chats localmente.', 1),
];

describe('tokens', () => {
  it('estimates text tokens approximately and monotonically', () => {
    expect(estimateTextTokens('')).toBe(0);
    expect(estimateTokens('')).toBe(0);
    const short = estimateTextTokens('Hello world');
    const long = estimateTextTokens('Hello world '.repeat(40));
    expect(short).toBeGreaterThan(0);
    expect(long).toBeGreaterThan(short);
    expect(estimateTokens('Hello world')).toBe(short);
  });

  it('adds framing overhead per message', () => {
    const text = 'Hola';
    expect(estimateMessageTokens({ role: 'user', text })).toBeGreaterThan(
      estimateTextTokens(text),
    );
    expect(estimateMessageTokens({ role: 'user', text })).toBe(
      estimateTextTokens('user') + estimateTextTokens(text) + 4,
    );
  });

  it('sums message tokens for a chat', () => {
    const total = estimateChatTokens(PAIR);
    expect(total).toBeGreaterThan(estimateMessageTokens(PAIR[0]!));
    expect(total).toBe(
      estimateMessageTokens(PAIR[0]!) + estimateMessageTokens(PAIR[1]!),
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

describe('buildContext', () => {
  it('handles an empty chat without NaN', () => {
    expect(buildContext([], 100)).toEqual({
      included: [],
      truncated: false,
      tokensIncluded: 0,
      tokensTotal: 0,
      percentage: 1,
    });
  });

  it('includes everything when the chat fits in the budget', () => {
    const budget = estimateChatTokens(PAIR) + 50;
    const context = buildContext(PAIR, budget);
    expect(context.included).toEqual(PAIR);
    expect(context.truncated).toBe(false);
    expect(context.tokensIncluded).toBe(estimateChatTokens(PAIR));
    expect(context.tokensTotal).toBe(estimateChatTokens(PAIR));
    expect(context.percentage).toBe(1);
  });

  it('truncates older messages and keeps included ones in chronological order', () => {
    const messages = conversation(12, 'mensaje con texto suficiente para contar tokens');
    const singleCost = estimateMessageTokens(messages[0]!);
    // Budget for ~4 messages: the 4 most recent ones must be included, oldest first.
    const budget = singleCost * 4 + 2;
    const context = buildContext(messages, budget);

    expect(context.truncated).toBe(true);
    expect(context.included.length).toBe(4);
    expect(context.included.map((item) => item.text)).toEqual(
      messages.slice(-4).map((item) => item.text),
    );
    expect(context.tokensTotal).toBe(estimateChatTokens(messages));
    expect(context.tokensIncluded).toBe(estimateChatTokens(context.included));
    expect(context.tokensIncluded).toBeLessThanOrEqual(budget);
    expect(context.percentage).toBeCloseTo(
      context.tokensIncluded / context.tokensTotal,
      6,
    );
    expect(context.percentage).toBeGreaterThan(0);
    expect(context.percentage).toBeLessThan(1);
  });

  it('stops at the first older message that does not fit (suffix only)', () => {
    const messages = conversation(5, 'bloque de texto');
    const lastThree = messages.slice(-3);
    const budget = estimateChatTokens(lastThree);
    const context = buildContext(messages, budget);
    expect(context.included.map((item) => item.text)).toEqual(
      lastThree.map((item) => item.text),
    );
    expect(context.truncated).toBe(true);
  });

  it('returns no messages when the most recent one alone exceeds the budget', () => {
    const messages = conversation(3, 'texto bastante largo para superar un presupuesto mínimo');
    const context = buildContext(messages, 1);
    expect(context.included).toEqual([]);
    expect(context.truncated).toBe(true);
    expect(context.tokensIncluded).toBe(0);
    expect(context.percentage).toBe(0);
  });
});

describe('buildSummary', () => {
  it('includes the title and first/last three messages, clipped to 200 chars', () => {
    const longText = 'x'.repeat(250);
    const messages: Message[] = [
      message('user', 'primero'),
      message('assistant', longText, 1),
      message('user', 'tercero', 2),
      message('assistant', 'cuarto', 3),
      message('user', 'quinto', 4),
      message('assistant', 'sexto', 5),
      message('user', 'séptimo', 6),
      message('assistant', 'octavo', 7),
    ];
    const summary = buildSummary(messages, '  Mi   chat  ');
    const lines = summary.split('\n');
    expect(lines[0]).toBe('Título: Mi chat');
    expect(lines[1]?.startsWith('Inicio: primero | ')).toBe(true);
    expect(lines[1]).toContain('…');
    expect(lines[1]).toContain(' | tercero');
    expect(lines[1]).not.toContain('x'.repeat(201));
    expect(lines[2]).toBe('Final: sexto | séptimo | octavo');
  });

  it('handles chats with few messages without repeating them', () => {
    expect(buildSummary([message('user', 'uno')], 'Chat corto')).toBe(
      'Título: Chat corto\nInicio: uno',
    );
    expect(buildSummary(PAIR, 'Dos')).toBe(
      'Título: Dos\nInicio: ¿Qué es InjectContext? | Una extensión de Chrome que guarda chats localmente.',
    );
    const four = conversation(4, 'mensaje');
    const summary = buildSummary(four, 'Cuatro');
    expect(summary).toContain('Inicio: mensaje #0 | mensaje #1 | mensaje #2');
    expect(summary).toContain('Final: mensaje #3');
    expect(summary.match(/mensaje #2/g)).toHaveLength(1);
  });

  it('handles an empty chat and a blank title', () => {
    expect(buildSummary([], '   ')).toBe('Título: Chat');
  });
});

describe('formatContextForInjection', () => {
  it('formats header, instructions, [summary], role-labelled messages and closing without truncation notice', () => {
    const summary = buildSummary(PAIR, buildContextTitle('InjectContext', 1));
    const text = formatContextForInjection(PAIR, summary, false, 1);

    expect(text).toMatch(/^\[Contexto de conversación previa — InjectContext\]\n\n/);
    expect(text).toContain('--- RESUMEN ---\n[summary] Título: InjectContext - 1\nInicio: ');
    expect(text).toContain('--- MENSAJES ---\n[user] ¿Qué es InjectContext?\n\n[assistant] ');
    expect(text).not.toContain('Contexto truncado');
    expect(text.trimEnd().endsWith('[Fin del contexto]')).toBe(true);
  });

  it('places the continuation/role/latest-changes instructions above --- RESUMEN ---', () => {
    const summary = buildSummary(PAIR, buildContextTitle('Landing Imprematica.com', 2));
    const text = formatContextForInjection(PAIR, summary, false, 1);

    const headerAt = text.indexOf('[Contexto de conversación previa — InjectContext]');
    const instructionsAt = text.indexOf('--- INSTRUCCIONES ---');
    const summaryAt = text.indexOf('--- RESUMEN ---');
    expect(headerAt).toBe(0);
    expect(instructionsAt).toBeGreaterThan(headerAt);
    expect(instructionsAt).toBeLessThan(summaryAt);
    expect(text).toContain(CONTEXT_INSTRUCTIONS);

    // This is a continuation of another chat and the model must only absorb the context.
    expect(text).toContain('Esta conversación es la continuación de otro chat.');
    expect(text).toContain('Lee y guarda únicamente el contexto que se incluye a continuación');
    expect(text).toContain('no respondas todavía a los mensajes anteriores');
    // Role adoption with both examples.
    expect(text).toContain('Toma el rol adecuado según el contexto del chat');
    expect(text).toContain('ingeniero en software senior experto en desarrollo web');
    expect(text).toContain('docente con experiencia impartiendo clases de inglés');
    // Previous chat name + " - n".
    expect(text).toContain('el mismo nombre del chat anterior seguido de " - n"');
    expect(text).toContain('[summary] Título: Landing Imprematica.com - 2');
    // Latest decisions win; removed features are not active.
    expect(text).toContain('solo los cambios y decisiones más recientes');
    expect(text).toContain('no lo consideres activo en el proyecto');
    expect(text).toContain('se habló alguna vez pero que ya no está en el proyecto');
    // Ready for the next message.
    expect(text).toContain('confirma que estás listo para el siguiente mensaje');
    // The instructions are the only section between the header and the summary.
    expect(text.slice(headerAt, instructionsAt)).not.toContain('---');
    expect(text.slice(instructionsAt, summaryAt)).toContain('--- INSTRUCCIONES ---');
  });

  it('builds the context name as "<chat title> - n"', () => {
    expect(buildContextTitle('ENGLISH CLASS', 1)).toBe('ENGLISH CLASS - 1');
    expect(buildContextTitle('  ENGLISH   CLASS  ', 2)).toBe('ENGLISH CLASS - 2');
    expect(buildContextTitle('Landing Imprematica.com', 12)).toBe('Landing Imprematica.com - 12');
    expect(buildContextTitle('   ', 1)).toBe('Chat - 1');
    expect(buildContextTitle('Chat', 0)).toBe('Chat - 1');
    expect(buildContextTitle('Chat', Number.NaN)).toBe('Chat - 1');
  });

  it('adds the truncation notice with the rounded percentage and avoids duplicating [summary]', () => {
    const summary = buildSummary(PAIR, 'InjectContext');
    const text = formatContextForInjection(PAIR, `[summary] ${summary}`, true, 0.954);
    expect(text).toContain(
      '[InjectContext] Contexto truncado: se incluyen los últimos 95% de la conversación.',
    );
    expect(text.match(/\[summary\]/g)).toHaveLength(1);
    expect(text.indexOf('--- MENSAJES ---')).toBeLessThan(
      text.indexOf('Contexto truncado'),
    );
    expect(text.indexOf('Contexto truncado')).toBeLessThan(text.indexOf('[Fin del contexto]'));
  });

  it('clamps the displayed percentage to 1..99 when truncated', () => {
    expect(percentageToPercent(0.999, true)).toBe(99);
    expect(percentageToPercent(0.0001, true)).toBe(1);
    expect(percentageToPercent(0.5, false)).toBe(100);
    const text = formatContextForInjection(PAIR, 'Título: X', true, 1);
    expect(text).toContain('últimos 99%');
    expect(text).not.toContain('últimos 100%');
  });
});

describe('sanitizeForContext', () => {
  it('removes emojis/pictographs and invisible chars while keeping arrows, text and indentation', () => {
    expect(sanitizeForContext('✅ Listo 🚀 → siguiente paso ⚠️')).toBe('Listo → siguiente paso');
    expect(sanitizeForContext('a\u200Bb\uFEFF c')).toBe('ab c');
    expect(sanitizeForContext('  línea   1  \n\n\n  línea   2  ')).toBe('línea 1\n  línea 2');
    expect(sanitizeForContext('código\n    if (x) {\n        return 1;\n    }\nfin')).toBe(
      'código\n    if (x) {\n        return 1;\n    }\nfin',
    );
    expect(sanitizeForContext('')).toBe('');
  });

  it('drops greetings, acknowledgements, courtesy closings and empty discourse markers', () => {
    const dirty =
      '¡Hola! Claro, aquí está la solución: usa Astro SSG.\nEn resumen, el build es estático. Espero que te ayude. Si tienes más preguntas, avísame.';
    const clean = sanitizeForContext(dirty);
    expect(clean).toContain('aquí está la solución: usa Astro SSG.');
    expect(clean).toContain('el build es estático.');
    expect(clean).not.toMatch(/¡Hola|Claro,|En resumen|Espero que|Si tienes más preguntas|avísame/);

    const english =
      'Hello! Sure! Use the static build. I hope this helps. Let me know if you have more questions.';
    expect(sanitizeForContext(english)).toBe('Use the static build.');
  });

  it('sanitizes message text and summary inside the injected context', () => {
    const dirty: Message[] = [
      message('user', '✅ Hola, ¿qué es Astro? 🚀', 0),
      message('assistant', '¡Hola! Claro, Astro es un framework web. Espero que te ayude.', 1),
    ];
    const summary = buildSummary(dirty, 'Charla 🚀');
    const text = formatContextForInjection(dirty, summary, false, 1);

    expect(text).toContain('[summary] Título: Charla');
    expect(text).toContain('--- RESUMEN ---\n[summary] Título: Charla\nInicio: ');
    expect(text).toContain('[user] ¿qué es Astro?');
    expect(text).toContain('[assistant] Astro es un framework web.');
    expect(text).not.toMatch(/[✅🚀]/);
    expect(text).not.toContain('Espero que te ayude');
  });
});

describe('character cap for DeepSeek messages', () => {
  it('computeMessageCharBudget leaves room for the fixed parts and buildContext honors maxChars', () => {
    expect(CONTEXT_MAX_CHARS).toBeLessThan(40_000);
    const big: Message[] = Array.from({ length: 20 }, (_, index) =>
      message(index % 2 === 0 ? 'user' : 'assistant', `mensaje ${index} ` + 'contenido '.repeat(220), index),
    );
    const summary = buildSummary(big, buildContextTitle('Chat largo', 1));
    const charBudget = computeMessageCharBudget(summary);
    expect(charBudget).toBeGreaterThan(0);
    expect(charBudget).toBeLessThan(CONTEXT_MAX_CHARS);

    const built = buildContext(big, 100_000, { maxChars: charBudget });
    expect(built.truncated).toBe(true);
    expect(built.included.length).toBeGreaterThan(0);
    expect(built.included.length).toBeLessThan(big.length);
    expect(built.included.map((item) => item.text)).toEqual(
      big.slice(-built.included.length).map((item) => item.text),
    );
    const text = formatContextForInjection(built.included, summary, built.truncated, built.percentage);
    expect(text.length).toBeLessThanOrEqual(CONTEXT_MAX_CHARS);
    expect(text).toContain('[Fin del contexto]');
    expect(text).toContain('contenido contenido');
  });

  it('returns no messages when the most recent message alone exceeds the character budget', () => {
    const huge: Message[] = [message('assistant', 'contenido '.repeat(600), 0)];
    const built = buildContext(huge, 100_000, { maxChars: 5_000 });
    expect(built.included).toEqual([]);
    expect(built.truncated).toBe(true);
    expect(built.percentage).toBe(0);
  });
});

describe('token formatting', () => {
  it('formats compact token counts like the HUD examples', () => {
    expect(formatCompactTokens(0)).toBe('0');
    expect(formatCompactTokens(950)).toBe('950');
    expect(formatCompactTokens(18_400)).toBe('18.4K');
    expect(formatCompactTokens(44_800)).toBe('44.8K');
    expect(formatCompactTokens(64_000)).toBe('64K');
    expect(formatCompactTokens(41_200)).toBe('41.2K');
    expect(formatCompactTokens(43_400)).toBe('43.4K');
    expect(formatEstimatedTokens(18_400)).toBe('≈18.4K');
  });
});
