import { LANGUAGES, setLang, t, useLang, type Lang } from '../lib/i18n';
import { IconGlobe } from './icons';

/** A small language menu, for pages outside the app (sign-in, invitations, questionnaires). */
export function LanguagePicker({ className = '' }: { className?: string }) {
  const lang = useLang();
  return (
    <label className={`inline-flex items-center gap-1.5 text-sm text-slate-600 ${className}`}>
      <IconGlobe size={16} />
      <span className="sr-only">{t('Language')}</span>
      <select aria-label={t('Language')} value={lang} onChange={(e) => setLang(e.target.value as Lang)} data-testid="language-public"
        className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm">
        {LANGUAGES.map((l) => <option key={l.code} value={l.code} lang={l.code}>{l.name}</option>)}
      </select>
    </label>
  );
}
