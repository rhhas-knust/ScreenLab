// ScreenLab's translations, without a library. English text is the key:
//   t('Include')  ·  t('{n} of {total} screened', { n, total })
// Text with no translation yet shows in English. The chosen language is kept
// on this device; the first visit follows the browser. Changing language
// re-renders the app (see LanguageRoot), so t() works anywhere.
import { Fragment, useSyncExternalStore, type ReactNode } from 'react';
import { fr } from './fr';
import { es } from './es';
import { pt } from './pt';
import { ar } from './ar';

export type Lang = 'en' | 'fr' | 'es' | 'pt' | 'ar';
export const LANGUAGES: { code: Lang; name: string; rtl?: boolean }[] = [
  { code: 'en', name: 'English' },
  { code: 'fr', name: 'Français' },
  { code: 'es', name: 'Español' },
  { code: 'pt', name: 'Português' },
  { code: 'ar', name: 'العربية', rtl: true },
];
export const DICTIONARIES: Record<Exclude<Lang, 'en'>, Record<string, string>> = { fr, es, pt, ar };

const KEY = 'screenlab.lang';
function initial(): Lang {
  try {
    const saved = localStorage.getItem(KEY) as Lang | null;
    if (saved && LANGUAGES.some((l) => l.code === saved)) return saved;
  } catch { /* private mode */ }
  const nav = typeof navigator !== 'undefined' ? navigator.language.slice(0, 2).toLowerCase() : 'en';
  return (LANGUAGES.find((l) => l.code === nav)?.code ?? 'en');
}

let current: Lang = typeof window === 'undefined' ? 'en' : initial();
const listeners = new Set<() => void>();
function apply() {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = current;
  document.documentElement.dir = LANGUAGES.find((l) => l.code === current)?.rtl ? 'rtl' : 'ltr';
}
apply();

export function getLang(): Lang { return current; }
export function setLang(l: Lang) {
  current = l;
  try { localStorage.setItem(KEY, l); } catch { /* private mode */ }
  apply();
  listeners.forEach((f) => f());
}
export function useLang(): Lang {
  return useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, () => current, () => current);
}

/** Translate English text, filling {placeholders}. Falls back to English. */
export function t(text: string, vars?: Record<string, string | number | boolean | null | undefined>): string {
  const out = current === 'en' ? text : DICTIONARIES[current][text] ?? text;
  return vars ? out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? (typeof vars[k] === 'number' ? fmtNum(vars[k] as number) : String(vars[k])) : m)) : out;
}
/** Translate text whose {placeholders} are elements (bold, links): t('Sent to {email}.', …) with nodes. */
export function tx(text: string, nodes: Record<string, ReactNode>): ReactNode {
  const parts = t(text).split(/\{(\w+)\}/);
  return parts.map((p, i) => (i % 2 ? <Fragment key={i}>{p in nodes ? nodes[p] : `{${p}}`}</Fragment> : p));
}
/** Singular or plural English key, chosen by n. */
export function tn(n: number, one: string, many: string, vars?: Record<string, string | number | boolean | null | undefined>): string {
  return t(n === 1 ? one : many, { n, ...vars });
}
const LOCALE: Record<Lang, string> = { en: 'en-GB', fr: 'fr-FR', es: 'es-ES', pt: 'pt-PT', ar: 'ar' };
export function locale(): string { return LOCALE[current]; }
export function fmtNum(n: number): string { return n.toLocaleString(current === 'ar' ? 'ar-u-nu-latn' : LOCALE[current]); }

/** Re-renders the whole app in the new language (the query cache above it is kept). */
export function LanguageRoot({ children }: { children: ReactNode }) {
  const lang = useLang();
  return <div key={lang} className="contents">{children}</div>;
}
