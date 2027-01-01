import { useLocale } from '@/lib/i18n';
import { fmtDay } from '@/lib/format';
import type { Manifest } from '@/lib/data';
import { m } from '@/paraglide/messages';
import { routeHref } from '@/lib/route';

const REPO_URL = 'https://github.com/hadim/olatu';
const CANDHIS_URL = 'https://candhis.cerema.fr';
const WIND_URL = 'https://meteo.data.gouv.fr';
const TIDE_URL = 'https://api-maree.fr';
const OPEN_LICENCE = 'Licence Ouverte 2.0';
const LINK = 'no-underline underline-offset-2 transition-colors hover:text-accent hover:underline';
/** Tall enough for a thumb on a phone, flush on a desktop. */
const NAV_LINK = `${LINK} inline-flex min-h-9 items-center md:min-h-0`;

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

  const sources = [
    {
      label: m.footer_waves(),
      ink: 'var(--accent-ink)',
      href: CANDHIS_URL,
      name: ['Candhis', partners].filter(Boolean).join(', '),
      title: credit,
      note: [OPEN_LICENCE, updated && `${m.footer_updated()} ${updated}`].filter(Boolean),
    },
    { label: m.footer_wind(), ink: 'var(--c-wind)', href: WIND_URL, name: 'Météo-France', note: [OPEN_LICENCE] },
    { label: m.footer_tides(), ink: 'var(--tide-ink)', href: TIDE_URL, name: 'api-maree.fr', title: m.tide_source(), note: ['Ifremer, Previmer, CC-BY'] },
  ];

  return (
    <footer className="mt-10 border-t border-line pt-5 text-[0.84rem] text-muted">
      {/* One source per kind of data, in the colour that kind has everywhere else on the page. */}
      <dl className="m-0 grid gap-x-8 gap-y-3.5 md:grid-cols-3">
        {sources.map((s) => (
          <div key={s.label} className="grid grid-cols-[4.2rem_minmax(0,1fr)] gap-x-3 md:block">
            <dt className="font-display font-semibold" style={{ color: s.ink }}>{s.label}</dt>
            <dd className="m-0">
              <a className={`${LINK} text-fg`} href={s.href} target="_blank" rel="noopener noreferrer" title={s.title}>
                {s.name}
              </a>
              <span className="mt-0.5 block text-[0.78rem]">
                {s.note.map((part, i) => (
                  <span key={i}>
                    {i > 0 && ' '}
                    <span className="whitespace-nowrap">{part}{i < s.note.length - 1 && ','}</span>
                  </span>
                ))}
              </span>
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-5 flex flex-wrap items-baseline justify-between gap-x-5 gap-y-1 border-t border-line pt-3 text-[0.8rem]">
        <nav aria-label={m.footer_legal()} className="flex flex-wrap gap-x-5">
          <a className={NAV_LINK} href={routeHref('legal')}>{m.footer_legal()}</a>
          <a className={NAV_LINK} href={routeHref('privacy')}>{m.footer_privacy()}</a>
          <a className={NAV_LINK} href={routeHref('contact')}>{m.footer_contact()}</a>
          <a className={NAV_LINK} href={REPO_URL} target="_blank" rel="noopener noreferrer">GitHub</a>
        </nav>
        {/* Which commit is live, and when it shipped. */}
        <span className="text-[0.78rem]">
          {m.footer_version()}{' '}
          {hasBuild ? (
            <a className={LINK} href={`${REPO_URL}/commit/${__COMMIT_HASH__}`} target="_blank" rel="noopener noreferrer" title={m.footer_build_title()}>
              <span className="font-mono text-[0.74rem]">{__COMMIT_HASH__}</span>
              {built ? `, ${built}` : ''}
            </a>
          ) : (
            <span className="font-mono text-[0.74rem]">dev</span>
          )}
        </span>
      </div>
    </footer>
  );
}
