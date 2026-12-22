import { describe, expect, it } from 'vitest';
import {
  MAX_SLUG_LENGTH,
  buildSlugBase,
  isValidDateStamp,
  nextAvailableSlug,
  slugifyTitle,
  toDateStamp,
} from '../src/lib/slug';

describe('slugifyTitle', () => {
  it('normalizes accents, case and punctuation to ASCII kebab-case', () => {
    expect(slugifyTitle('Sobre nosotros Impremática')).toBe('sobre-nosotros-imprematica');
    expect(slugifyTitle('  ¡Hola, mundo!  ')).toBe('hola-mundo');
    expect(slugifyTitle('Añoranza y café')).toBe('anoranza-y-cafe');
    expect(slugifyTitle('C++ / Rust & Go')).toBe('c-rust-go');
  });

  it('falls back to "chat" when nothing usable remains', () => {
    expect(slugifyTitle('')).toBe('chat');
    expect(slugifyTitle('¿¿??')).toBe('chat');
    expect(slugifyTitle('中文标题')).toBe('chat');
  });
});

describe('date stamps', () => {
  it('formats local dates as YYYY-MM-DD', () => {
    expect(toDateStamp(new Date(2026, 11, 21, 0, 30))).toBe('2026-12-21');
    expect(toDateStamp('2026-01-05')).toBe('2026-01-05');
  });

  it('validates real calendar dates only', () => {
    expect(isValidDateStamp('2026-12-21')).toBe(true);
    expect(isValidDateStamp('2024-02-29')).toBe(true);
    expect(isValidDateStamp('2025-02-29')).toBe(false);
    expect(isValidDateStamp('2026-13-01')).toBe(false);
    expect(isValidDateStamp('21-12-2026')).toBe(false);
    expect(isValidDateStamp(undefined)).toBe(false);
  });
});

describe('nextAvailableSlug', () => {
  const date = '2026-12-21';

  it('builds <date>_<slug>', () => {
    expect(buildSlugBase(date, 'Mi primera charla')).toBe('2026-12-21_mi-primera-charla');
  });

  it('keeps the full slug within the 40 character limit', () => {
    const longTitle =
      'Una conversación larguísima sobre arquitectura de extensiones de Chrome y contexto local';
    const slug = nextAvailableSlug(date, longTitle, new Set());
    expect(slug.length).toBeLessThanOrEqual(MAX_SLUG_LENGTH);
    expect(slug.startsWith('2026-12-21_')).toBe(true);
    expect(slug.endsWith('-')).toBe(false);
  });

  it('resolves collisions with -2, -3... suffixes without exceeding the limit', () => {
    const title = 'Proyecto';
    const first = nextAvailableSlug(date, title, new Set());
    const second = nextAvailableSlug(date, title, new Set([first]));
    const third = nextAvailableSlug(date, title, new Set([first, second]));
    expect(first).toBe('2026-12-21_proyecto');
    expect(second).toBe('2026-12-21_proyecto-2');
    expect(third).toBe('2026-12-21_proyecto-3');
  });

  it('truncates the stem before adding a suffix so collisions stay valid', () => {
    const title = 'abcdefghijklmnopqrstuvwxyz1234567890';
    const first = nextAvailableSlug(date, title, new Set());
    const second = nextAvailableSlug(date, title, new Set([first]));
    const third = nextAvailableSlug(date, title, new Set([first, second]));
    expect(first.length).toBe(40);
    expect(second.length).toBeLessThanOrEqual(40);
    expect(third.length).toBeLessThanOrEqual(40);
    expect(second.endsWith('-2')).toBe(true);
    expect(third.endsWith('-3')).toBe(true);
    expect(new Set([first, second, third]).size).toBe(3);
  });
});
