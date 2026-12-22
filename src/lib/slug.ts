/** Maximum length of a full slug, including the `YYYY-MM-DD_` prefix and any
 * collision suffix (`-2`, `-3`, ...). */
export const MAX_SLUG_LENGTH = 40;

const DATE_PREFIX_LENGTH = 'YYYY-MM-DD_'.length;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * Converts a Date, epoch milliseconds or `YYYY-MM-DD` string to a local
 * calendar date stamp (`YYYY-MM-DD`). Using local time here is intentional:
 * a chat saved at 00:30 in Madrid belongs to that local day.
 */
export function toDateStamp(input: Date | number | string = new Date()): string {
  if (typeof input === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.trim());
    if (match && isValidDateStamp(input.trim())) return input.trim();
    const parsed = new Date(input);
    if (!Number.isNaN(parsed.getTime())) return toDateStamp(parsed);
    return toDateStamp(new Date());
  }
  const date = typeof input === 'number' ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) return toDateStamp(new Date());
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** True for a real calendar date in `YYYY-MM-DD` format. */
export function isValidDateStamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}

/**
 * Normalizes a chat title to an ASCII, lowercase, hyphen-separated fragment.
 * Examples: "Sobre nosotros Impremática" -> "sobre-nosotros-imprematica".
 */
export function slugifyTitle(title: string): string {
  const normalized = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return normalized || 'chat';
}

/** Builds the base slug (without collision suffix) for a date and title. */
export function buildSlugBase(date: string, title: string): string {
  const stamp = isValidDateStamp(date) ? date : toDateStamp(new Date());
  const prefix = `${stamp}_`;
  const maxTitleLength = MAX_SLUG_LENGTH - DATE_PREFIX_LENGTH;
  const titlePart = slugifyTitle(title)
    .slice(0, maxTitleLength)
    .replace(/-+$/g, '');
  return `${prefix}${titlePart || 'chat'}`;
}

/**
 * Returns the first free slug for a chat. Collisions get `-2`, `-3`, ... while
 * keeping the full slug within 40 characters.
 */
export function nextAvailableSlug(
  date: string,
  title: string,
  usedSlugs: ReadonlySet<string>,
): string {
  const base = buildSlugBase(date, title);
  if (!usedSlugs.has(base)) return base;

  let counter = 2;
  for (;;) {
    const suffix = `-${counter}`;
    const stem = base.slice(0, MAX_SLUG_LENGTH - suffix.length).replace(/-+$/g, '');
    const candidate = `${stem}${suffix}`;
    if (!usedSlugs.has(candidate)) return candidate;
    counter += 1;
  }
}
