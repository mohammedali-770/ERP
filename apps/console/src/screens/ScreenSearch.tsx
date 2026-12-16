import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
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
export function ScreenSearch({ lang, open, entries, recent, onClose }: {
  lang: Lang;
  open: boolean;
  entries: readonly ScreenEntry[];
  recent: readonly string[];
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();

  const searching = query.trim() !== '';
  const shown = useMemo(
    () => (searching ? searchScreens(entries, query) : entriesFor(recent, entries)),
    [entries, query, recent, searching],
  );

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
      {!searching && shown.length > 0 ? <h3>{t(lang, 'finder_recent')}</h3> : null}
      <ul id={listId} role="listbox" aria-label={searching ? t(lang, 'finder_title') : t(lang, 'finder_recent')}>
        {shown.map((entry, i) => (
          <li
            key={entry.id}
            id={optionId(i)}
            role="option"
            aria-selected={i === active}
            onMouseMove={() => setActive(i)}
            onClick={() => go(entry)}
          >
            <span>{label(lang, entry.labelKey)}</span>
            {entry.groupKey !== null ? <span className="screen-search-group">{label(lang, entry.groupKey)}</span> : null}
          </li>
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
