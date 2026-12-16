import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { label, t, type Lang } from '../i18n.ts';
import { entriesFor, searchScreens, type ScreenEntry } from '../screen-search.ts';

/**
 * The screen search: a modal dialog opened by Ctrl K (⌘ K) or the top bar's button. The
 * logic is screen-search.ts's; this is the combobox around it.
 *
 * A native <dialog> opened with showModal(): the browser keeps focus inside it, closes it
 * on Escape and returns focus to what opened it. Opening a screen sets the hash, so the
 * shell's leave guard asks first when a form holds unsaved lines, as every menu link does.
 */
export function ScreenSearch({ lang, open, entries, favourites, recent, onClose }: {
  lang: Lang;
  open: boolean;
  entries: readonly ScreenEntry[];
  /** The person's favourite screens, kept on them (preferences.ts): shown first when nothing is typed. */
  favourites: readonly string[];
  recent: readonly string[];
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();

  const searching = query.trim() !== '';
  // With nothing typed: favourites, then recent screens that are not favourites too.
  const starred = useMemo(() => entriesFor(favourites, entries), [entries, favourites]);
  const shown = useMemo(
    () => (searching
      ? searchScreens(entries, query)
      : [...starred, ...entriesFor(recent.filter((r) => !favourites.includes(r)), entries)]),
    [entries, favourites, query, recent, searching, starred],
  );
  const firstRecent = searching ? -1 : starred.length;

  useEffect(() => {
    const d = dialog.current;
    if (d === null) return;
    if (open && !d.open) {
      setQuery('');
      setActive(0);
      d.showModal();
      field.current?.focus();
    } else if (!open && d.open) {
      d.close();
    }
  }, [open]);

  useEffect(() => setActive(0), [query]);

  // Keep the option the arrow keys reach in view, in a list taller than its box.
  useEffect(() => {
    if (!open) return;
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open, listId]);

  function go(entry: ScreenEntry | undefined) {
    if (entry === undefined) return;
    onClose();
    window.location.hash = entry.id;
  }

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => (shown.length === 0 ? 0 : (a + 1) % shown.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (shown.length === 0 ? 0 : (a - 1 + shown.length) % shown.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      go(shown[active]);
    }
  }

  const optionId = (i: number) => `${listId}-${i}`;

  return (
    <dialog
      ref={dialog}
      className="screen-search"
      aria-labelledby={`${listId}-title`}
      onClose={onClose}
      onClick={(e) => {
        // A click on the backdrop lands on the dialog itself.
        if (e.target === dialog.current) onClose();
      }}
    >
      <h2 id={`${listId}-title`}>{t(lang, 'finder_title')}</h2>
      <label className="field">
        <span className="field-label">{t(lang, 'finder_field')}</span>
        <input
          ref={field}
          type="search"
          role="combobox"
          aria-expanded={shown.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={shown.length > 0 ? optionId(active) : undefined}
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKey}
        />
      </label>
      <ul id={listId} role="listbox" aria-label={t(lang, 'finder_title')}>
        {shown.map((entry, i) => (
          <Fragment key={entry.id}>
          {!searching && i === 0 && starred.length > 0
            ? <li role="presentation" className="screen-search-heading">{t(lang, 'finder_favourites')}</li> : null}
          {i === firstRecent ? <li role="presentation" className="screen-search-heading">{t(lang, 'finder_recent')}</li> : null}
          <li
            id={optionId(i)}
            role="option"
            aria-selected={i === active}
            onMouseMove={() => setActive(i)}
            onClick={() => go(entry)}
          >
            <span>{label(lang, entry.labelKey)}</span>
            {entry.groupKey !== null ? <span className="screen-search-group">{label(lang, entry.groupKey)}</span> : null}
          </li>
          </Fragment>
        ))}
      </ul>
      <p className="screen-search-note" role="status">
        {searching
          ? (shown.length === 0 ? t(lang, 'finder_none', { q: query.trim() }) : t(lang, 'finder_count', { n: shown.length }))
          : (shown.length === 0 ? t(lang, 'finder_start') : '')}
      </p>
      <p className="screen-search-keys" aria-hidden="true">{t(lang, 'finder_keys')}</p>
    </dialog>
  );
}
