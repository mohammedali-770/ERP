/**
 * Scanning (Spicy Meal merge, Phase E; ADR-0300 B3): a scan button beside an item finder, and
 * the lookup every finder asks first. barcodes.ts holds the logic the tests read.
 *
 * The camera is opened only when the person presses Scan, read through the browser's own
 * BarcodeDetector, and closed as soon as a code is read or the dialog is closed. No picture is
 * kept or sent: only the code read, as if it had been typed. Where the browser cannot read a
 * barcode, the dialog says so and takes the code typed instead.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Item } from '../api.ts';
import { cameraScanAvailable, mayBeScan, SCAN_FORMATS } from '../barcodes.ts';
import type { Ctx } from '../context.ts';
import { t } from '../i18n.ts';
import { Icon } from './Icon.tsx';

/**
 * The item a scan names at `facilityId`, or null where nothing matched or the code is no scan:
 * the finder then searches names as it always has. Any other failure is the caller's to show.
 */
export async function itemByScan(ctx: Ctx, facilityId: string | null, code: string): Promise<Item | null> {
  if (!mayBeScan(code)) return null;
  const match = await ctx.api.findItemByScan(facilityId, code.trim());
  if (!match.ok) return null;
  const item = await ctx.api.getItem(facilityId, match.value.item_id);
  return item.ok ? item.value : null;
}

interface Detector { detect(source: HTMLVideoElement): Promise<readonly { rawValue: string }[]> }
type DetectorClass = { new (o?: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> };

/** A Scan button that opens the camera, or a box to type the code where there is none. */
export function ScanButton({ ctx, onCode }: { ctx: Ctx; onCode: (code: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="small scan-btn no-print" aria-label={t(ctx.lang, 'scan_barcode')}
        title={t(ctx.lang, 'scan_barcode')} onClick={() => setOpen(true)}>
        <Icon name="scan" /> <span>{t(ctx.lang, 'scan')}</span>
      </button>
      {open ? <ScanDialog ctx={ctx} onClose={() => setOpen(false)} onCode={(c) => { setOpen(false); onCode(c); }} /> : null}
    </>
  );
}

function ScanDialog({ ctx, onClose, onCode }: { ctx: Ctx; onClose: () => void; onCode: (code: string) => void }) {
  const { lang } = ctx;
  const live = cameraScanAvailable(window as unknown as Parameters<typeof cameraScanAvailable>[0]);
  const video = useRef<HTMLVideoElement | null>(null);
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  // Read through a ref, so a new callback each render does not reopen the camera.
  const codeRef = useRef(onCode);
  codeRef.current = onCode;

  useEffect(() => {
    if (!live) return;
    let stopped = false;
    let stream: MediaStream | null = null;
    let frame = 0;
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        // Closed while the browser was still asking: stop the camera it has just opened.
        if (stopped || video.current === null) { stream.getTracks().forEach((tr) => tr.stop()); return; }
        video.current.srcObject = stream;
        await video.current.play();
        const Detector = (window as unknown as { BarcodeDetector: DetectorClass }).BarcodeDetector;
        let formats = [...SCAN_FORMATS];
        try {
          const supported = await Detector.getSupportedFormats?.();
          if (supported) formats = formats.filter((f) => supported.includes(f));
        } catch { /* ask for the whole list */ }
        const detector = new Detector(formats.length > 0 ? { formats } : undefined);
        const look = async () => {
          if (stopped || video.current === null) return;
          try {
            const codes = await detector.detect(video.current);
            const code = codes.find((c) => c.rawValue.trim() !== '')?.rawValue.trim();
            if (code !== undefined) { codeRef.current(code); return; }
          } catch { /* a frame not ready yet */ }
          frame = requestAnimationFrame(() => void look());
        };
        void look();
      } catch {
        if (!stopped) setProblem(t(lang, 'scan_no_camera'));
      }
    })();
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach((tr) => tr.stop());
    };
  }, [live, lang]);

  useEffect(() => {
    // Taken first, on the capture phase, and marked handled, so Escape closes this dialog
    // alone and never the record panel beneath it.
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);

  function submit(e: FormEvent) {
    // A finder sits inside a stock or production form: its submit must never reach that form.
    e.preventDefault();
    e.stopPropagation();
    if (typed.trim() !== '') onCode(typed.trim());
  }

  // Drawn on the page's body, outside any form the finder sits in.
  return createPortal(
    <div className="scan-overlay" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="scan-box" role="dialog" aria-modal="true" aria-label={t(lang, 'scan_barcode')}>
        <div className="scan-head">
          <strong>{t(lang, 'scan_barcode')}</strong>
          <button type="button" className="small" onClick={onClose}>{t(lang, 'scan_close')}</button>
        </div>
        {live && problem === null ? (
          <>
            <div className="scan-view"><video ref={video} playsInline muted /><span className="scan-line" aria-hidden="true" /></div>
            <p className="muted">{t(lang, 'scan_point')}</p>
          </>
        ) : <p className="notice warn">{problem ?? t(lang, window.isSecureContext ? 'scan_no_reader' : 'scan_not_secure')}</p>}
        <form className="scan-type" onSubmit={submit}>
          <label>
            <span>{t(lang, 'scan_or_type')}</span>
            <input dir="ltr" autoComplete="off" maxLength={60} value={typed} autoFocus={!live}
              onChange={(e) => setTyped(e.target.value)} />
          </label>
          <button type="submit" className="primary small">{t(lang, 'scan_use')}</button>
        </form>
      </div>
    </div>,
    document.body,
  );
}
