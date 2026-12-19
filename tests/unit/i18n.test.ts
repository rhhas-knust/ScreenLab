import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JS build script
import { collectKeys } from '../../scripts/i18n-keys.mjs';
import { DICTIONARIES, LANGUAGES, setLang, t, tn } from '../../src/lib/i18n';

const keys: string[] = collectKeys('src');
const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');

describe('translations', () => {
  it('finds the interface text', () => {
    expect(keys.length).toBeGreaterThan(400);
  });

  for (const { code } of LANGUAGES.filter((l) => l.code !== 'en')) {
    const dict = DICTIONARIES[code as Exclude<typeof code, 'en'>] as Record<string, string>;
    it(`${code} translates every key`, () => {
      expect(keys.filter((k) => !dict[k])).toEqual([]);
    });
    it(`${code} keeps every {placeholder}`, () => {
      expect(keys.filter((k) => dict[k] && placeholders(dict[k]) !== placeholders(k))).toEqual([]);
    });
  }

  it('falls back to English and fills placeholders', () => {
    setLang('fr');
    expect(t('Sign in')).toBe('Se connecter');
    expect(t('no such key here')).toBe('no such key here');
    expect(tn(2, '{n} project', '{n} projects')).toBe('2 projets');
    setLang('en');
    expect(t('Sign in')).toBe('Sign in');
  });
});
