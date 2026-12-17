import { useEffect, useRef, useState } from 'react';
import { quietRead } from '../refresh.ts';
import type { Failure, HomeCard, ManagementFigure } from '../api.ts';
import type { Ctx } from '../context.ts';
import { t, type Lang } from '../i18n.ts';
import { riyadhToday } from '../costing.ts';
import {
  asksFigures, CARD_VIEWS, cardsInOrder, change, FIGURE_VIEWS, figuresInOrder, homeMonth, needsAttention, periodDays,
} from '../home.ts';
import { formatMinor, formatRiyadh } from '../transfer-prices.ts';
import { FailureNotice, Loading, Notice } from './ui.tsx';

/**
 * The home cards (module 19, ADR-0040), drawn under the launcher's tiles as "Waiting for you"
 * (Spicy Meal merge plan, Phase A): erp.home_cards() for the person where they are working,
 * one card each, every card a link to the list it counts. Asked when the page opens, when the
 * facility worked at changes, and when the person presses Refresh, and quietly on the refresh tick (refresh.ts).
 */
export function Home({ ctx }: { ctx: Ctx }) {
  const { api, lang, facilityId } = ctx;
  const [cards, setCards] = useState<readonly HomeCard[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [asked, setAsked] = useState(0);
  // Only the newest read may draw, as on the lists.
  const seq = useRef(0);
  const [figures, setFigures] = useState<readonly ManagementFigure[] | null>(null);
  const figureSeq = useRef(0);

  // The tick last read on (refresh.ts): the home reads again quietly on it, keeping its cards.
  const lastTick = useRef(ctx.refreshTick);
  const lastFigureTick = useRef(ctx.refreshTick);

  useEffect(() => {
    const quiet = quietRead(lastTick.current, ctx.refreshTick);
    lastTick.current = ctx.refreshTick;
    const mine = ++seq.current;
    if (!quiet) {
      setCards(null);
      setFailure(null);
    }
    void api.homeCards({ facilityId, month: homeMonth(new Date()) }).then((answer) => {
      if (mine !== seq.current) return;
      if (answer.ok) setCards(cardsInOrder(answer.value));
      else if (!ctx.onFailure(answer)) setFailure(answer);
    });
    return () => {
      seq.current++;
    };
  }, [api, facilityId, asked, ctx.refreshTick]);

  // The dashboard (0044, ADR-0053): organisation-wide only, for Riyadh's today. A figure the
  // person may not open never comes back; with none, the section is not drawn. Asked with the
  // cards, on the same doings and the same tick.
  useEffect(() => {
    const quiet = quietRead(lastFigureTick.current, ctx.refreshTick);
    lastFigureTick.current = ctx.refreshTick;
    const mine = ++figureSeq.current;
    if (!quiet) setFigures(null);
    if (!asksFigures(facilityId)) return;
    void api.managementFigures(riyadhToday(new Date())).then((answer) => {
      if (mine !== figureSeq.current) return;
      if (answer.ok) setFigures(figuresInOrder(answer.value));
      else if (!ctx.onFailure(answer)) setFailure(answer);
    });
    return () => {
      figureSeq.current++;
    };
  }, [api, facilityId, asked, ctx.refreshTick]);

  return (
    <section className="lx-sec home-waiting">
      <header className="page-header">
        <h2 className="lx-h">{t(lang, 'lx_waiting')}</h2>
        <div className="actions">
          <button type="button" className="small" disabled={cards === null && failure === null}
            onClick={() => setAsked((n) => n + 1)}>{t(lang, 'home_refresh')}</button>
        </div>
      </header>
      <p className="muted">{t(lang, 'home_hint')}</p>

      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {cards === null && failure === null ? <Loading lang={lang} /> : null}
      {cards !== null && cards.length === 0 ? <Notice tone="info" text={t(lang, 'home_nothing_shown')} /> : null}
      {cards !== null && cards.length > 0 ? (
        <ul className="home-cards">
          {cards.map((c) => {
            const view = CARD_VIEWS[c.card];
            return (
              <li key={c.card}>
                <a className={needsAttention(c) ? 'home-card attention' : 'home-card'} href={view.href}>
                  <h2>{t(lang, view.title)}</h2>
                  <span className="home-count"><bdi dir="ltr">{c.total}</bdi></span>
                  {c.value_minor !== null && c.total > 0 ? (
                    <span className="home-value"><bdi dir="ltr">{formatMinor(lang, c.value_minor, c.currency ?? undefined)}</bdi></span>
                  ) : null}
                  <span className="muted">
                    {c.oldest_at !== null ? t(lang, 'home_oldest_waiting', { time: formatRiyadh(lang, c.oldest_at) })
                      : view.attention && c.total === 0 ? t(lang, 'home_nothing_waiting')
                        : t(lang, view.hint)}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      ) : null}
      {figures !== null && figures.length > 0 ? <Figures lang={lang} figures={figures} /> : null}
    </section>
  );
}

/** A period said as its first and last day, in the reader's language. */
function sayPeriod(lang: Lang, from: string, to: string): string {
  const { first, last } = periodDays(from, to);
  const f = new Intl.DateTimeFormat(lang === 'ar' ? 'ar' : 'en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return `${f.format(new Date(`${first}T00:00:00Z`))} – ${f.format(new Date(`${last}T00:00:00Z`))}`;
}

/** This month so far against the same days last month, one row a figure, each opening its page. */
function Figures({ lang, figures }: { lang: Lang; figures: readonly ManagementFigure[] }) {
  const first = figures[0]!;
  return (
    <section className="home-figures">
      <h2>{t(lang, 'home_figures')}</h2>
      <p className="muted">{t(lang, 'home_figures_hint', {
        this: sayPeriod(lang, first.this_from, first.this_to), last: sayPeriod(lang, first.last_from, first.last_to),
      })}</p>
      <table className="table">
        <thead>
          <tr>
            <th scope="col">{t(lang, 'home_figure')}</th>
            <th scope="col" className="figure">{t(lang, 'home_figure_this')}</th>
            <th scope="col" className="figure">{t(lang, 'home_figure_last')}</th>
            <th scope="col" className="figure">{t(lang, 'home_figure_change')}</th>
          </tr>
        </thead>
        <tbody>
          {figures.map((f) => {
            const c = change(f.this_minor, f.last_minor);
            return (
              <tr key={f.figure}>
                <th scope="row">
                  <a href={FIGURE_VIEWS[f.figure].href}>{t(lang, FIGURE_VIEWS[f.figure].title)}</a>
                  {f.partial ? <span className="muted"> *</span> : null}
                </th>
                <td className="figure"><bdi dir="ltr">{formatMinor(lang, f.this_minor, f.currency)}</bdi></td>
                <td className="figure"><bdi dir="ltr">{formatMinor(lang, f.last_minor, f.currency)}</bdi></td>
                <td className="figure">
                  {c.kind === 'same' ? t(lang, 'home_figure_no_change')
                    : c.kind === 'new' ? t(lang, 'home_figure_new')
                      : <bdi dir="ltr">{c.percent}</bdi>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {figures.some((f) => f.partial) ? <p className="muted">* {t(lang, 'home_figure_partial')}</p> : null}
    </section>
  );
}
