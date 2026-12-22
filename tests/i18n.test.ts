import { describe, expect, it } from 'vitest';
import { EXTENSION_VERSION } from '../src/lib/constants';
import {
  describeError,
  detectInitialLanguage,
  dictionaries,
  formatMessage,
  t,
} from '../src/lib/i18n';
import { buildDiskReadme } from '../src/lib/readme';

describe('i18n dictionaries', () => {
  it('have the exact same keys in Spanish and English', () => {
    const esKeys = Object.keys(dictionaries.es).sort();
    const enKeys = Object.keys(dictionaries.en).sort();
    expect(enKeys).toEqual(esKeys);
  });

  it('contain no empty strings', () => {
    for (const language of ['es', 'en'] as const) {
      for (const [key, value] of Object.entries(dictionaries[language])) {
        expect(value.trim().length, `${language}:${key}`).toBeGreaterThan(0);
      }
    }
  });

  it('keep every non-README Spanish/English pair with identical placeholders', () => {
    for (const key of Object.keys(dictionaries.es) as Array<keyof typeof dictionaries.es>) {
      if (key === 'diskReadme.content') continue;
      const placeholders = (text: string): string[] =>
        Array.from(text.matchAll(/\{(\w+)\}/g), (match) => match[1] as string).sort();
      expect(placeholders(dictionaries.en[key]), key).toEqual(
        placeholders(dictionaries.es[key]),
      );
    }
  });

  it('interpolates named placeholders and leaves unknown ones untouched', () => {
    expect(formatMessage('Hola {name}, {count} chats', { name: 'Ana', count: 3 })).toBe(
      'Hola Ana, 3 chats',
    );
    expect(formatMessage('Valor {missing}', {})).toBe('Valor {missing}');
    expect(t('en', 'step4.found', { count: 12 })).toBe('12 chats loaded.');
  });

  it('detects the initial language from the browser locale', () => {
    expect(detectInitialLanguage('es-ES')).toBe('es');
    expect(detectInitialLanguage('es-419')).toBe('es');
    expect(detectInitialLanguage('en-US')).toBe('en');
    expect(detectInitialLanguage('fr-FR')).toBe('en');
  });

  it('describes known and unknown error codes in both languages', () => {
    expect(describeError('es', 'FOLDER_PERMISSION_DENIED')).toContain('permiso');
    expect(describeError('en', 'FOLDER_PERMISSION_DENIED')).toContain('permission');
    expect(describeError('en', 'SAVE_FAILED', 'disk full')).toContain('disk full');
    expect(describeError('es', 'SOMETHING_NEW', 'detalle')).toContain('detalle');
  });

  it('generates the on-disk README in the requested language', () => {
    const es = buildDiskReadme('es');
    const en = buildDiskReadme('en');
    expect(es).toContain('InjectContext');
    expect(es).toContain(EXTENSION_VERSION);
    expect(es).toContain('registry.json');
    expect(es).toContain('64000');
    expect(es).toContain('0.30');
    expect(es.endsWith('\n')).toBe(true);
    expect(en).toContain('saved data');
    expect(en).not.toBe(es);
  });
});
