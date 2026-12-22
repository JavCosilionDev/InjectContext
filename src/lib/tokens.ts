import { Tiktoken } from 'js-tiktoken/lite';
import cl100kBase from 'js-tiktoken/ranks/cl100k_base';
import type { Message, Settings } from './types';

/**
 * Token estimation, truncation, local summary and context formatting.
 *
 * The estimator is approximate: DeepSeek does not publish a browser tokenizer,
 * so we use js-tiktoken's `cl100k_base` encoding and mark every UI value with
 * "≈". No network calls are involved: the rank table is bundled.
 *
 * Phase 2 adds the pieces the HUD needs:
 * - `buildContext`: keeps the most recent messages that fit in the budget.
 * - `buildSummary`: local heuristic with title + first/last messages.
 * - `formatContextForInjection`: the exact Spanish block pasted into DeepSeek.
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
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return getEncoder().encode(text).length;
}

/** Alias kept from Phase 1 (same behaviour as `estimateTokens`). */
export function estimateTextTokens(text: string): number {
  return estimateTokens(text);
}

/**
 * Approximate tokens for one message, including a small framing overhead for
 * the role label and separators (roughly 4 tokens per message).
 */
export function estimateMessageTokens(message: Pick<Message, 'role' | 'text'>): number {
  return estimateTextTokens(message.role) + estimateTextTokens(message.text) + 4;
}

/** Approximate token count for a list of messages. */
export function estimateChatTokens(
  messages: ReadonlyArray<Pick<Message, 'role' | 'text'>>,
): number {
  let total = 0;
  for (const message of messages) {
    total += estimateMessageTokens(message);
  }
  return total;
}

/**
 * Useful token budget: context window minus the safety reserve.
 * Defaults: 64 000 * (1 - 0.30) = 44 800.
 */
export function computeUsefulTokenBudget(
  settings: Pick<Settings, 'context_max_tokens' | 'reserve_ratio'>,
): number {
  const usableRatio = Math.max(0, Math.min(1, 1 - settings.reserve_ratio));
  return Math.floor(settings.context_max_tokens * usableRatio);
}

export interface BuiltContext {
  /** Messages that fit in the budget, oldest first (chronological order). */
  included: Message[];
  /** True when at least one older message was left out. */
  truncated: boolean;
  tokensIncluded: number;
  tokensTotal: number;
  /** Fraction in [0, 1]: `tokensIncluded / tokensTotal` (1 for an empty chat). */
  percentage: number;
}

/**
 * DeepSeek's web chat rejects a single message longer than roughly 40,000
 * characters with "Content is too long. Please shorten it and try again.".
 * Injected contexts are capped well below that, counting the whole message
 * (instructions + summary + messages + notices).
 */
export const CONTEXT_MAX_CHARS = 30_000;
/** Extra room for the truncation notice digits, separators and title suffixes. */
const CONTEXT_CHAR_MARGIN = 128;

export interface BuildContextOptions {
  /** Maximum characters for the formatted `--- MENSAJES ---` block (optional). */
  maxChars?: number;
}

const INVISIBLE_CHARS_PATTERN = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/gu;
const EMOJI_PATTERN =
  /(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|[\uFE0E\uFE0F\u200D\u20E3\u{1F3FB}-\u{1F3FF}\u{1F1E6}-\u{1F1FF}\u2700-\u27BF\u2600-\u27BF\u2B00-\u2BFF])+/gu;
const GREETING_START_PATTERN =
  /^(?:[ \t]*¡?(?:hola|buenas|buenos d[ií]as|buenas tardes|buenas noches|hey|hi|hello)[!.,:;]?[ \t]*)+/iu;
const ACK_START_PATTERN =
  /^(?:[ \t]*¡?(?:claro|por supuesto|genial|perfecto|excelente|entendido|de acuerdo|buena pregunta|interesante|sin problema|con gusto|sure|of course|great|perfect|excellent|awesome|got it|understood)[!.,:;]+[ \t]*)+/iu;

/** Conversational filler / closing lines that add no context on their own. */
const FILLER_PATTERNS: readonly RegExp[] = [
  /(?:^|(?<=[.!?\n]))[ \t]*Espero que (?:esto |ello )?(?:te )?(?:ayude|sirva|sea de ayuda)[^.!?\n]*[.!?]?[ \t]*/giu,
  /(?:^|(?<=[.!?\n]))[ \t]*Si (?:tienes|ten[eé]s|necesitas|quieres) (?:alguna |alg[uú]n )?(?:otra |m[aá]s )?(?:pregunta|duda|aclaraci[oó]n)[^.!?\n]*[.!?]?[ \t]*/giu,
  /(?:^|(?<=[.!?\n]))[ \t]*(?:No dudes en|No vaciles en) (?:preguntar|consultar|escribirme)[^.!?\n]*[.!?]?[ \t]*/giu,
  /(?:^|(?<=[.!?\n]))[ \t]*(?:Av[ií]same|Dime|Cu[eé]ntame) si (?:necesitas|quieres|tienes)[^.!?\n]*[.!?]?[ \t]*/giu,
  /(?:^|(?<=[.!?\n]))[ \t]*Quedo atento[^.!?\n]*[.!?]?[ \t]*/giu,
  /(?:^|(?<=[.!?\n]))[ \t]*I hope (?:this|that|it) helps[^.!?\n]*[.!?]?[ \t]*/giu,
  /(?:^|(?<=[.!?\n]))[ \t]*Hope (?:this|that) helps[^.!?\n]*[.!?]?[ \t]*/giu,
  /(?:^|(?<=[.!?\n]))[ \t]*Let me know if (?:you )?(?:have|need|want)[^.!?\n]*[.!?]?[ \t]*/giu,
  /(?:^|(?<=[.!?\n]))[ \t]*Feel free to (?:ask|reach out)[^.!?\n]*[.!?]?[ \t]*/giu,
  // Discourse markers that only decorate the sentence that follows.
  /(?:^|(?<=[.!?\n]))[ \t]*(?:En resumen|En conclusi[oó]n|En otras palabras|B[aá]sicamente|Dicho esto|Como puedes ver|Como ves|Cabe (?:destacar|señalar) que|Es importante (?:señalar|mencionar|destacar) que|Ten en cuenta que|Hay que tener en cuenta que)[,:]?[ \t]*/giu,
  /(?:^|(?<=[.!?\n]))[ \t]*(?:In summary|In conclusion|In other words|Basically|That said|As you can see|It(?:'s| is) (?:important|worth) (?:to note|noting|mentioning) that|Keep in mind that|Note that)[,:]?[ \t]*/giu,
];

/**
 * Cleans one piece of conversation text before it is injected: removes
 * emojis/pictographs and invisible characters, drops conversational filler
 * (greetings, acknowledgements, courtesy closings and empty discourse
 * markers), joins lone bullet markers with their content and compacts
 * whitespace while preserving line breaks and indentation.
 */
export function sanitizeForContext(text: string): string {
  if (!text) return '';
  let value = text
    .replace(/\r\n?/g, '\n')
    .replace(INVISIBLE_CHARS_PATTERN, '')
    .replace(EMOJI_PATTERN, '')
    .replace(GREETING_START_PATTERN, '')
    .replace(ACK_START_PATTERN, '');
  for (const pattern of FILLER_PATTERNS) {
    value = value.replace(pattern, '');
  }
  value = value.replace(/\n[ \t]*[-*•][ \t]*\n/g, '\n- ');

  return value
    .split('\n')
    .map((line) => {
      const withoutTrailing = line.replace(/[ \t\u00A0]+$/g, '');
      if (withoutTrailing.trim().length === 0) return '';
      const indentMatch = /^[ \t\u00A0]*/.exec(withoutTrailing)![0];
      const indent = indentMatch.replace(/\t/g, '  ');
      const body = withoutTrailing
        .slice(indentMatch.length)
        .replace(/[ \t\u00A0]+/g, ' ');
      return `${indent}${body}`;
    })
    .filter((line) => line.trim().length > 0 && !/^[-*•]+$/.test(line.trim()))
    .join('\n')
    .trim();
}

/** One message as it appears inside the `--- MENSAJES ---` block. */
export function formatContextMessage(message: Pick<Message, 'role' | 'text'>): string {
  return `[${message.role}] ${sanitizeForContext(message.text)}`;
}

/**
 * Picks context messages from the END of the conversation backwards until the
 * token budget (and, when given, the character budget for the formatted
 * message block) is exhausted, then returns them in chronological order. If
 * the most recent message alone exceeds a budget, nothing is included.
 */
export function buildContext(
  messages: ReadonlyArray<Message>,
  budget: number,
  options: BuildContextOptions = {},
): BuiltContext {
  const safeBudget = Math.max(0, Math.floor(budget));
  const maxChars =
    typeof options.maxChars === 'number' && Number.isFinite(options.maxChars)
      ? Math.max(0, Math.floor(options.maxChars))
      : Number.POSITIVE_INFINITY;
  const tokensTotal = estimateChatTokens(messages);

  if (messages.length === 0) {
    return {
      included: [],
      truncated: false,
      tokensIncluded: 0,
      tokensTotal: 0,
      percentage: 1,
    };
  }

  const includedReversed: Message[] = [];
  let tokensIncluded = 0;
  let charsIncluded = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    const cost = estimateMessageTokens(message);
    const messageChars =
      formatContextMessage(message).length + (includedReversed.length > 0 ? 2 : 0);
    if (tokensIncluded + cost > safeBudget || charsIncluded + messageChars > maxChars) {
      break;
    }
    includedReversed.push(message);
    tokensIncluded += cost;
    charsIncluded += messageChars;
  }

  const included = includedReversed.reverse();
  const truncated = included.length < messages.length;
  const percentage = tokensTotal > 0 ? tokensIncluded / tokensTotal : 1;

  return { included, truncated, tokensIncluded, tokensTotal, percentage };
}

export const SUMMARY_EDGE_COUNT = 3;
export const SUMMARY_SNIPPET_MAX_CHARS = 200;

/** Collapses whitespace and clips a message to 200 characters for the summary. */
function summarizeSnippet(text: string): string {
  const normalized = sanitizeForContext(text).replace(/\s+/g, ' ').trim();
  if (normalized.length <= SUMMARY_SNIPPET_MAX_CHARS) return normalized;
  return `${normalized.slice(0, SUMMARY_SNIPPET_MAX_CHARS - 1).trimEnd()}…`;
}

/**
 * Local heuristic summary:
 *   Título: <title>
 *   Inicio: <first up to 3 messages, 200 chars each, joined by " | ">
 *   Final:  <last up to 3 messages, 200 chars each, joined by " | ">
 *
 * Short chats (<= 3 messages) only need the `Inicio` line. For 4–6 messages
 * the `Final` line omits messages already shown in `Inicio` so nothing is
 * repeated. `formatContextForInjection` labels the whole block as `[summary]`.
 */
export function buildSummary(
  messages: ReadonlyArray<Message>,
  title: string,
): string {
  const cleanTitle = sanitizeForContext(title).replace(/\s+/g, ' ').trim() || 'Chat';
  const lines: string[] = [`Título: ${cleanTitle}`];
  if (messages.length === 0) return lines.join('\n');

  const firstCount = Math.min(SUMMARY_EDGE_COUNT, messages.length);
  const first = messages.slice(0, firstCount).map((message) => summarizeSnippet(message.text));
  lines.push(`Inicio: ${first.join(' | ')}`);

  if (messages.length > SUMMARY_EDGE_COUNT) {
    const tailStart = messages.length - SUMMARY_EDGE_COUNT;
    const tail = messages
      .slice(tailStart)
      .filter((_, offset) => tailStart + offset >= firstCount)
      .map((message) => summarizeSnippet(message.text));
    if (tail.length > 0) lines.push(`Final: ${tail.join(' | ')}`);
  }

  return lines.join('\n');
}

/**
 * Converts the fraction returned by `buildContext` into the integer shown in
 * the UI. A truncated context is clamped to 1..99 so the HUD never claims
 * "100%" while dropping messages.
 */
export function percentageToPercent(percentage: number, truncated = false): number {
  if (!truncated) return 100;
  const clamped = Number.isFinite(percentage) ? Math.max(0, Math.min(1, percentage)) : 0;
  if (clamped === 0) return 0;
  const rounded = Math.round(clamped * 100);
  if (rounded === 0) return 1;
  return Math.max(1, Math.min(99, rounded));
}

/**
 * Fixed instruction block placed above `--- RESUMEN ---`. Spanish on purpose:
 * it is part of the message sent to the model, not UI copy.
 *
 * - Continuation of a previous chat: read and keep only the context.
 * - Latest decisions win: something planned early and later removed is NOT an
 *   active part of the project ("it was once discussed but is no longer in it").
 * - Adopt a role that fits the chat (examples included).
 * - Use the previous chat's name plus " - n" as the context name.
 * - Confirm readiness for the next user message.
 */
export const CONTEXT_INSTRUCTIONS = [
  '--- INSTRUCCIONES ---',
  'Esta conversación es la continuación de otro chat. Lee y guarda únicamente el contexto que se incluye a continuación; no respondas todavía a los mensajes anteriores.',
  '- Toma el rol adecuado según el contexto del chat (por ejemplo, "ingeniero en software senior experto en desarrollo web" o "docente con experiencia impartiendo clases de inglés") y mantén ese rol.',
  '- Usa como nombre de este contexto el mismo nombre del chat anterior seguido de " - n" (donde n es el número de chats cargados con este contexto), tal como aparece en la línea "Título:" del resumen.',
  '- Ten en cuenta solo los cambios y decisiones más recientes: si algo se planeó al inicio del chat y después se eliminó o cambió, no lo consideres activo en el proyecto; trátalo solo como algo que se habló alguna vez pero que ya no está en el proyecto.',
  '- Cuando hayas leído el contexto, confirma que estás listo para el siguiente mensaje.',
].join('\n');

/**
 * Context name shown to the model: the previous chat title plus " - n", where
 * n is how many times that saved chat has been loaded as context (>= 1).
 */
export function buildContextTitle(title: string, loadCount: number): string {
  const cleanTitle = sanitizeForContext(title).replace(/\s+/g, ' ').trim() || 'Chat';
  const count = Number.isFinite(loadCount) ? Math.max(1, Math.floor(loadCount)) : 1;
  return `${cleanTitle} - ${count}`;
}

/**
 * Characters left for the `--- MENSAJES ---` block once the fixed parts of the
 * injected message (header, instructions, summary, labels, notice and footer)
 * are discounted from `CONTEXT_MAX_CHARS`. `summary` must be the summary that
 * will be injected (`[summary]` is added if missing, same as in
 * `formatContextForInjection`).
 */
export function computeMessageCharBudget(
  summary: string,
  maxChars: number = CONTEXT_MAX_CHARS,
): number {
  const summaryText = summary.trim();
  const summaryBlock = summaryText.startsWith('[summary]')
    ? summaryText
    : `[summary] ${summaryText}`;
  const fixed = formatContextForInjection([], summaryBlock, true, 100).length;
  return Math.max(0, Math.floor(maxChars) - fixed - CONTEXT_CHAR_MARGIN);
}

/**
 * Formats the context text that will be pasted into DeepSeek's composer.
 * The format is fixed in Spanish (it is data sent to the model, not UI copy):
 *
 *   [Contexto de conversación previa — InjectContext]
 *   --- INSTRUCCIONES ---   (continuation, role, name " - n", latest changes)
 *   --- RESUMEN ---
 *   [summary] Título: <title> - <n>
 *   --- MENSAJES ---
 *   [user] ...
 *   [Fin del contexto]
 */
export function formatContextForInjection(
  messages: ReadonlyArray<Message>,
  summary: string,
  truncated: boolean,
  percentage: number,
): string {
  const summaryText = summary.trim();
  const summaryBlock = summaryText.startsWith('[summary]')
    ? summaryText
    : `[summary] ${summaryText}`;

  const messagesBlock = messages.map(formatContextMessage).join('\n\n');

  const blocks: string[] = [
    '[Contexto de conversación previa — InjectContext]',
    CONTEXT_INSTRUCTIONS,
    `--- RESUMEN ---\n${summaryBlock}`,
    `--- MENSAJES ---\n${messagesBlock}`,
  ];

  if (truncated) {
    const percent = percentageToPercent(percentage, true);
    blocks.push(
      `[InjectContext] Contexto truncado: se incluyen los últimos ${percent}% de la conversación.`,
    );
  }

  blocks.push('[Fin del contexto]');
  return `${blocks.join('\n\n')}\n`;
}

/**
 * Compact token label without the "≈" mark: 18400 -> "18.4K", 64000 -> "64K".
 * Uses a dot as decimal separator in both languages to match the HUD examples.
 */
export function formatCompactTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0';
  if (tokens < 1000) return String(Math.round(tokens));
  const thousands = tokens / 1000;
  const rounded = thousands >= 100 ? Math.round(thousands) : Math.round(thousands * 10) / 10;
  return `${Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)}K`;
}

/** "≈18.4K" */
export function formatEstimatedTokens(tokens: number): string {
  return `≈${formatCompactTokens(tokens)}`;
}
