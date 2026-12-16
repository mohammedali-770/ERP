/*
 * The console's service worker: keeps the console's own page and files, so that a reload
 * without a connection still opens it and says so (src/offline.ts), and nothing more.
 *
 * Plain JavaScript in public/, served as it is at /sw.js: a worker must be one file at
 * the scope's root, and Vite copies public/ untouched (apps/* may build, ADR-0021 §4; this
 * needs no build). test/offline.test.ts loads this file and drives every handler.
 *
 * WHAT IT KEEPS: the page (/), and the files under /assets/ that the page, its scripts
 * and its style sheet name. Vite names each of those by its content, so a name is never
 * reused for other bytes, and a kept file can be served without asking.
 *
 * WHAT IT NEVER KEEPS OR TOUCHES: any request but a GET; any request to another origin,
 * which is where the edge functions are; and any path of its own origin but the page and
 * /assets/. Those pass to the network as if there were no worker. The edge's answers are
 * the records, a person's and a PIN's attempts included, and are no-store (api.ts):
 * nothing here may become a second copy of them.
 *
 * THE PAGE IS ASKED FOR FIRST, every time there is a connection, so a deploy reaches the
 * person on their next load. Only when the network fails is the kept page served. When a
 * fresh page differs from the kept one, a new build has landed: the files it names are
 * fetched, and only once all have arrived do they replace the old build's, in one go, so
 * a failure halfway never leaves a page whose files are missing.
 */
const SHELL = 'erp-console-shell-v1';
const ASSETS = 'erp-console-assets-v1';
/** Where a new build is written in full before any of it replaces the old one. */
const NEXT = 'erp-console-assets-next';
const PAGE = '/';

/** The /assets/ files a page, script or style sheet names. The .woff twins of .woff2 fonts are left: no browser that runs a worker asks for them. */
function named(text) {
  const found = new Set();
  for (const m of text.matchAll(/\/assets\/[A-Za-z0-9._-]+/g)) {
    if (!m[0].endsWith('.woff')) found.add(m[0]);
  }
  return [...found];
}

/** The page's files, and the files they name in turn (fonts, pictures): one level is all a Vite build has. */
async function build(html) {
  const files = new Map();
  for (const path of named(html)) {
    const response = await fetch(path, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    files.set(path, response.clone());
    if (path.endsWith('.js') || path.endsWith('.css')) {
      for (const inner of named(await response.text())) {
        if (files.has(inner)) continue;
        const r = await fetch(inner, { cache: 'no-cache' });
        if (!r.ok) throw new Error(`${inner}: ${r.status}`);
        files.set(inner, r);
      }
    }
  }
  return files;
}

/**
 * Keeps a page and its build. Nothing is replaced unless every file arrived and was
 * stored: the build is written to a cache of its own first, so a write refused halfway
 * (storage full) leaves the old build and the page that names it whole (found in review).
 * Only then are the files copied over and the page kept.
 */
async function keep(html, page) {
  const files = await build(html);
  await caches.delete(NEXT);
  const next = await caches.open(NEXT);
  try {
    for (const [path, response] of files) await next.put(path, response);
  } catch (e) {
    await caches.delete(NEXT);
    throw e;
  }
  // Every file is stored: the old build goes, and the new one is copied in before the page
  // that names it is kept. A failure from here leaves a kept page whose files are still all
  // there, the old page's included, because the old files go only after the new page is kept.
  const assets = await caches.open(ASSETS);
  for (const [path] of files) {
    const stored = await next.match(path);
    if (stored === undefined) throw new Error(`${path}: not stored`);
    await assets.put(path, stored);
  }
  const shell = await caches.open(SHELL);
  await shell.put(PAGE, page);
  const current = new Set(files.keys());
  for (const request of await assets.keys()) {
    const path = typeof request === 'string' ? request : new URL(request.url).pathname;
    if (!current.has(path)) await assets.delete(request);
  }
  await caches.delete(NEXT);
}

/** The page from the network, kept when it is a new build; the kept page when there is no network. */
async function page(request, waitUntil) {
  const shell = await caches.open(SHELL);
  let fresh;
  try {
    fresh = await fetch(request);
  } catch {
    const kept = await shell.match(PAGE);
    return kept ?? Response.error();
  }
  const type = fresh.headers.get('content-type') ?? '';
  if (fresh.ok && type.includes('text/html')) {
    const html = await fresh.clone().text();
    const kept = await shell.match(PAGE);
    const before = kept === undefined ? null : await kept.text();
    if (html !== before) {
      // Kept after the page is answered: a failed fetch of a file leaves the old build whole.
      waitUntil(keep(html, new Response(html, { headers: { 'content-type': type } })).catch(() => undefined));
    }
  }
  return fresh;
}

/** A file of a build: kept, or fetched and kept. */
async function asset(request, path) {
  const assets = await caches.open(ASSETS);
  const kept = await assets.match(path);
  if (kept !== undefined) return kept;
  const fresh = await fetch(request);
  if (fresh.ok) {
    // Keeping it is a convenience: a refused write (storage full) must not turn a file
    // that arrived into a network error, and stop the console opening online (found in review).
    try {
      await assets.put(path, fresh.clone());
    } catch {
      // Served, not kept.
    }
  }
  return fresh;
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    // The first visit's page loaded before any worker ran, so its build is kept here.
    try {
      const fresh = await fetch(PAGE, { cache: 'no-cache' });
      const type = fresh.headers.get('content-type') ?? '';
      if (fresh.ok && type.includes('text/html')) {
        const html = await fresh.text();
        await keep(html, new Response(html, { headers: { 'content-type': type } }));
      }
    } catch {
      // Offline at install: the next page load with a connection keeps it.
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name !== SHELL && name !== ASSETS) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(page(request, (p) => event.waitUntil(p)));
    return;
  }
  if (url.pathname.startsWith('/assets/') && url.search === '') {
    event.respondWith(asset(request, url.pathname));
  }
});
