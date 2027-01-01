import { useLocale } from '@/lib/i18n';
import { fmtDay } from '@/lib/format';
import type { Manifest } from '@/lib/data';
import { m } from '@/paraglide/messages';
import { routeHref } from '@/lib/route';

const REPO_URL = 'https://github.com/hadim/olatu';
const CANDHIS_URL = 'https://candhis.cerema.fr';
const WIND_URL = 'https://meteo.data.gouv.fr';
const TIDE_URL = 'https://api-maree.fr';
const LINK = 'text-muted no-underline underline-offset-2 transition-colors hover:text-accent hover:underline';

// Build stamp: format the deployed commit's calendar date in the active locale. Uses a
// fixed UTC noon (not a bare `new Date(iso)`) so the displayed day never tz-shifts — this
// is build metadata, not a buoy reading.
function formatCommitDate(iso: string, locale: string): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!parts) return '';
  const [, y, mo, d] = parts;
  const dt = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), 12));
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric' }).format(dt);
}

/** `manifest` is null on the legal pages and before the first tier lands — the credit still
 *  renders, it just carries no date yet. */
export default function Footer({ manifest = null }: { manifest?: Manifest | null }) {
  const { locale } = useLocale();
  const hasBuild = __COMMIT_HASH__ !== 'dev' && __COMMIT_DATE__ !== '';
  const built = __COMMIT_DATE__ ? formatCommitDate(__COMMIT_DATE__, locale) : '';

  // The Licence Ouverte grants redistribution *provided* the reuse names the source AND the
  // date the reused information was last updated — so this is a licence term, not a nicety.
  // It is the newest READING (span.end), not the build clock: an upstream feed that froze days
  // ago is still rebuilt every 30 min, and must not be credited with today's date.
  const updated = manifest ? fmtDay(Date.parse(manifest.span.end), locale, manifest.timezone) : '';
  const partners = (manifest?.buoy.partners ?? []).join(', ');
  const credit = manifest?.source?.credit ?? m.footer_data_title();

  return (
    <footer className="mt-8 flex flex-wrap items-baseline gap-x-5 gap-y-2 border-t border-line pt-4 text-[0.8rem] text-muted">
      <span>
        <a className={LINK} href={CANDHIS_URL} target="_blank" rel="noopener noreferrer" title={credit}>
          {m.footer_waves()} Candhis{partners && `, ${partners}`}
        </a>
        {updated && `, ${m.footer_updated()} ${updated}`}
      </span>
      <a className={LINK} href={WIND_URL} target="_blank" rel="noopener noreferrer" title="Météo-France, Licence Ouverte 2.0 (Etalab)">
        {m.footer_wind()} Météo-France
      </a>
      <a className={LINK} href={TIDE_URL} target="_blank" rel="noopener noreferrer" title={m.tide_source()}>
        {m.footer_tides()} api-maree.fr
      </a>
      <span className="flex flex-wrap gap-x-4 gap-y-2 md:ml-auto">
        <a className={LINK} href={routeHref('legal')}>{m.footer_legal()}</a>
        <a className={LINK} href={routeHref('privacy')}>{m.footer_privacy()}</a>
        <a className={LINK} href={routeHref('contact')}>{m.footer_contact()}</a>
        <a className={LINK} href={REPO_URL} target="_blank" rel="noopener noreferrer">GitHub</a>
        {/* Which commit is live, and when it shipped. */}
        {hasBuild ? (
          <a className={`font-mono text-[0.74rem] ${LINK}`} href={`${REPO_URL}/commit/${__COMMIT_HASH__}`} target="_blank" rel="noopener noreferrer" title={m.footer_build_title()}>
            {__COMMIT_HASH__}
            {built ? `, ${built}` : ''}
          </a>
        ) : (
          <span className="font-mono text-[0.74rem]">dev</span>
        )}
      </span>
    </footer>
  );
}
