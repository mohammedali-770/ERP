import { useEffect, useRef, useState } from 'react';
import type { Failure, HomeCard } from '../api.ts';
import type { Ctx } from '../context.ts';
import { t } from '../i18n.ts';
import { CARD_VIEWS, cardsInOrder, homeMonth, needsAttention } from '../home.ts';
import { formatMinor, formatRiyadh } from '../transfer-prices.ts';
import { FailureNotice, Loading, Notice } from './ui.tsx';

/**
 * The home page (module 19, ADR-0040): erp.home_cards() for the person where they are working,
 * one card each, every card a link to the list it counts. Asked when the page opens, when the
 * facility worked at changes, and when the person presses Refresh; never on a timer (home.ts).
 */
export function Home({ ctx }: { ctx: Ctx }) {
  const { api, lang, facilityId } = ctx;
  const [cards, setCards] = useState<readonly HomeCard[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [asked, setAsked] = useState(0);
  // Only the newest read may draw, as on the lists.
  const seq = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    setCards(null);
    setFailure(null);
    void api.homeCards({ facilityId, month: homeMonth(new Date()) }).then((answer) => {
      if (mine !== seq.current) return;
      if (answer.ok) setCards(cardsInOrder(answer.value));
      else if (!ctx.onFailure(answer)) setFailure(answer);
    });
    return () => {
      seq.current++;
    };
  }, [api, facilityId, asked]);

  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'home')}</h1>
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
    </section>
  );
}
