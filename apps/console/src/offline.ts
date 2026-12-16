/**
 * Offline support for the console: what the person is told when the browser loses its
 * connection, and how the app's own files are kept so a reload without one still opens.
 *
 * Plain TypeScript with no React in it, so test/offline.test.ts drives it under Node; the
 * service worker it registers is public/sw.js, which that test loads and drives too.
 *
 * WHAT OFFLINE MEANS HERE (Phase 3, 2026-12-16): tell and hold. The console
 *
 *   - SAYS SO, on every screen, the sign-in page and the page that opens a session
 *     included, for as long as the browser reports no connection;
 *   - SENDS NOTHING ON ITS OWN. A change sent without a connection gets no answer, and the
 *     write lifecycle already treats that as in doubt (write.ts): Retry sends exactly that
 *     request again, Start over reads the record first. Nothing is queued, and nothing is
 *     re-sent when the connection returns. Every write states the stamp it was made
 *     against and the facility it acts from (ADR-0024), so a change kept and sent hours
 *     later would be refused as stale, or would be a decision nobody made at that moment;
 *   - ASKS NOTHING ON ITS OWN when the connection returns either: every request moves the
 *     session's idle clock (0014), as the bell's rule says (notifications.ts). The person
 *     presses Try again, Retry or a link;
 *   - OPENS WITHOUT A CONNECTION, from the copy of its own page and files the service
 *     worker keeps (public/sw.js). It keeps nothing the edge answers: those are the
 *     records, a person's included, and they are no-store at the edge (api.ts).
 *
 * The PRD's offline operation (OFF-001 to OFF-014) is the branch runtime's and the POS's,
 * proved by spikes/offline-sync. The console is the back office; it is not that.
 *
 * Requirements: SEC-008 · ADR-0021 · ADR-0024
 */

/** The part of `window` connectivity reads: a navigator, and its online and offline events. */
export interface ConnectivityHost {
  readonly navigator: { readonly onLine?: boolean };
  addEventListener(type: 'online' | 'offline', listener: () => void): void;
  removeEventListener(type: 'online' | 'offline', listener: () => void): void;
}

export interface Connectivity {
  /**
   * False only when the browser says it has no connection. `navigator.onLine` true says
   * only that some network is there, not that the edge answers, so true is never taken as
   * a promise: a request still fails as it would, and is in doubt as it would be.
   */
  online(): boolean;
  /** Calls `listener` with the new state on every change; returns the unsubscribe. */
  subscribe(listener: (online: boolean) => void): () => void;
}

export function connectivity(host: ConnectivityHost): Connectivity {
  const online = () => host.navigator.onLine !== false;
  return {
    online,
    subscribe(listener) {
      const changed = () => listener(online());
      host.addEventListener('online', changed);
      host.addEventListener('offline', changed);
      return () => {
        host.removeEventListener('online', changed);
        host.removeEventListener('offline', changed);
      };
    },
  };
}

/** The service worker's path, at the site's root so its scope is the whole console. */
export const SHELL_WORKER = '/sw.js';

/** The part of `navigator.serviceWorker` registration needs. */
export interface WorkerContainer {
  register(url: string, options: { scope: string; updateViaCache: 'none' }): Promise<unknown>;
}

/**
 * Registers the shell's service worker in a production build only. In development Vite
 * serves modules one by one and changes them on every save; a worker keeping them would
 * serve yesterday's code. `updateViaCache: 'none'` makes the browser check the worker's
 * own file on every load, so a fix to it is never held back by an HTTP cache. A browser
 * without service workers, or one that refuses (a private window), just opens online
 * only: nothing else depends on it.
 */
export async function registerShell(production: boolean, container: WorkerContainer | undefined): Promise<boolean> {
  if (!production || container === undefined) return false;
  try {
    await container.register(SHELL_WORKER, { scope: '/', updateViaCache: 'none' });
    return true;
  } catch {
    return false;
  }
}
