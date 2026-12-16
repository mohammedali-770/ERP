import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { STRINGS } from '../src/i18n.ts';
import { connectivity, registerShell, SHELL_WORKER, type ConnectivityHost } from '../src/offline.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const WORKER = read('apps/console/public/sw.js');
const APP = read('apps/console/src/App.tsx');
const SIGN_IN = read('apps/console/src/screens/SignIn.tsx');
const MAIN = read('apps/console/src/main.tsx');

// ---------------------------------------------------------------------------------------
// connectivity
// ---------------------------------------------------------------------------------------

function host(onLine: boolean | undefined) {
  const listeners = new Map<string, Set<() => void>>();
  const h = {
    navigator: { onLine } as { onLine?: boolean },
    addEventListener(type: string, l: () => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(l);
    },
    removeEventListener(type: string, l: () => void) {
      listeners.get(type)?.delete(l);
    },
    fire(type: 'online' | 'offline') {
      h.navigator.onLine = type === 'online';
      for (const l of listeners.get(type) ?? []) l();
    },
    count: () => [...listeners.values()].reduce((n, s) => n + s.size, 0),
  };
  return h;
}

test('only a browser that says it has no connection is offline', () => {
  assert.equal(connectivity(host(true) as ConnectivityHost).online(), true);
  assert.equal(connectivity(host(undefined) as ConnectivityHost).online(), true);
  assert.equal(connectivity(host(false) as ConnectivityHost).online(), false);
});

test('a change of connection is reported, and unsubscribing stops it', () => {
  const h = host(true);
  const seen: boolean[] = [];
  const stop = connectivity(h as ConnectivityHost).subscribe((v) => seen.push(v));
  h.fire('offline');
  h.fire('online');
  assert.deepEqual(seen, [false, true]);
  stop();
  assert.equal(h.count(), 0);
  h.fire('offline');
  assert.deepEqual(seen, [false, true]);
});

test('the worker is registered only in a production build, at the root, never through the HTTP cache', async () => {
  const calls: unknown[] = [];
  const container = { register: async (url: string, options: unknown) => { calls.push([url, options]); } };
  assert.equal(await registerShell(false, container), false);
  assert.equal(await registerShell(true, undefined), false);
  assert.deepEqual(calls, []);
  assert.equal(await registerShell(true, container), true);
  assert.deepEqual(calls, [[SHELL_WORKER, { scope: '/', updateViaCache: 'none' }]]);
  // A browser that refuses opens online only.
  assert.equal(await registerShell(true, { register: async () => { throw new Error('refused'); } }), false);
  assert.match(MAIN, /registerShell\(import\.meta\.env\.PROD,/);
});

// ---------------------------------------------------------------------------------------
// The screens
// ---------------------------------------------------------------------------------------

test('every screen says when there is no connection, in both languages', () => {
  // The shell, and the page that opens a session; the sign-in page through its prop.
  assert.equal(APP.match(/^\s*\{offlineNotice\}$/gm)?.length, 2);
  assert.match(APP, /offlineNotice=\{offlineNotice\}/);
  assert.match(SIGN_IN, /\{offlineNotice\}/);
  for (const lang of ['en', 'ar'] as const) {
    assert.ok(STRINGS[lang].offline_notice.length > 0);
    assert.ok(STRINGS[lang].try_again.length > 0);
    // The notice names the button the person presses, as that language labels it.
    assert.ok(STRINGS[lang].offline_notice.includes(STRINGS[lang].retry), lang);
    assert.ok(STRINGS[lang].offline_notice.includes(STRINGS[lang].try_again), lang);
  }
});

test('the connection coming back asks for nothing: every request moves the idle clock', () => {
  // The subscription sets state and nothing else; the session is asked again only on Try again.
  assert.match(APP, /useEffect\(\(\) => link\.subscribe\(setOnline\), \[link\]\);/);
  assert.doesNotMatch(APP, /addEventListener\('online'/);
  assert.match(APP, /setSessionAsk\(\(n\) => n \+ 1\)/);
  const effectDeps = APP.match(/\}, \[api, token, facilityId, onFailure, sessionAsk\]\);/);
  assert.ok(effectDeps, 'the session is asked again when Try again is pressed');
  // `online` is read by no effect: it only chooses what is shown.
  for (const deps of APP.matchAll(/\}, \[([^\]]*)\]\);/g)) {
    assert.doesNotMatch(deps[1]!, /\bonline\b/);
  }
});

// ---------------------------------------------------------------------------------------
// The service worker, loaded as the browser would and driven through its events
// ---------------------------------------------------------------------------------------

const ORIGIN = 'https://console.example';
const EDGE = 'https://edge.example/functions/v1';

function html(build: string) {
  return `<!doctype html><html><head><script type="module" src="/assets/index-${build}.js"></script>`
    + `<link rel="stylesheet" href="/assets/index-${build}.css"></head><body><div id="root"></div></body></html>`;
}

interface Site { [path: string]: { body: string; type: string; status?: number } }

function site(build: string): Site {
  return {
    '/': { body: html(build), type: 'text/html' },
    [`/assets/index-${build}.js`]: { body: `const m="/assets/mark-${build}.svg";`, type: 'text/javascript' },
    [`/assets/index-${build}.css`]: {
      body: `@font-face{src:url(/assets/font-${build}.woff2),url(/assets/font-${build}.woff)}`, type: 'text/css',
    },
    [`/assets/mark-${build}.svg`]: { body: '<svg/>', type: 'image/svg+xml' },
    [`/assets/font-${build}.woff2`]: { body: 'w2', type: 'font/woff2' },
    [`/assets/font-${build}.woff`]: { body: 'w1', type: 'font/woff' },
  };
}

type Req = { url: string; method: string; mode: string };

function worker() {
  const handlers = new Map<string, (event: unknown) => void>();
  const stores = new Map<string, Map<string, Response>>();
  const net = { up: true, site: site('a') as Site, asked: [] as string[] };
  /** Storage refuses a write whose key this matches, as a full quota does. */
  const storage = { refuses: (_key: string) => false };
  let claimed = false;
  let skipped = false;

  const pathOf = (input: string | Req) => {
    const raw = typeof input === 'string' ? input : input.url;
    return new URL(raw, ORIGIN).pathname;
  };
  const caches = {
    async open(name: string) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name)!;
      return {
        async match(key: string) {
          const r = store.get(key);
          return r === undefined ? undefined : r.clone();
        },
        async put(key: string, response: Response) {
          assert.equal(typeof key, 'string');
          if (storage.refuses(key)) throw new Error('QuotaExceededError');
          store.set(key, response);
        },
        async keys() { return [...store.keys()]; },
        async delete(key: string) { return store.delete(key); },
      };
    },
    async delete(name: string) { return stores.delete(name); },
    async keys() { return [...stores.keys()]; },
  };
  async function fetch(input: string | Req) {
    const path = pathOf(input);
    net.asked.push(path);
    if (!net.up) throw new TypeError('Failed to fetch');
    const page = net.site[path];
    if (page === undefined) return new Response('', { status: 404 });
    return new Response(page.body, { status: page.status ?? 200, headers: { 'content-type': page.type } });
  }
  const self = {
    location: { origin: ORIGIN },
    addEventListener(type: string, h: (event: unknown) => void) { handlers.set(type, h); },
    skipWaiting: async () => { skipped = true; },
    clients: { claim: async () => { claimed = true; } },
  };
  vm.runInNewContext(WORKER, { self, caches, fetch, Response, URL });

  async function lifecycle(type: 'install' | 'activate') {
    const waits: Promise<unknown>[] = [];
    handlers.get(type)!({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
  }
  /** A request; undefined when the worker lets it pass to the network untouched. */
  async function request(url: string, method = 'GET', mode = 'cors') {
    let answer: Promise<Response> | undefined;
    const waits: Promise<unknown>[] = [];
    handlers.get('fetch')!({
      request: { url, method, mode },
      respondWith: (p: Promise<Response>) => { answer = p; },
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    });
    if (answer === undefined) return undefined;
    const response = await answer;
    await Promise.all(waits);
    return response;
  }
  const kept = (name: 'erp-console-shell-v1' | 'erp-console-assets-v1') => [...(stores.get(name)?.keys() ?? [])].sort();
  return { net, storage, stores, lifecycle, request, kept, state: () => ({ claimed, skipped }) };
}

test('installing keeps the first page and every file its build names, but no .woff twin', async () => {
  const w = worker();
  await w.lifecycle('install');
  assert.deepEqual(w.kept('erp-console-shell-v1'), ['/']);
  assert.deepEqual(w.kept('erp-console-assets-v1'), [
    '/assets/font-a.woff2', '/assets/index-a.css', '/assets/index-a.js', '/assets/mark-a.svg',
  ]);
  assert.equal(w.state().skipped, true);
});

test('installing without a connection keeps nothing and still installs', async () => {
  const w = worker();
  w.net.up = false;
  await w.lifecycle('install');
  assert.deepEqual(w.kept('erp-console-shell-v1'), []);
  assert.equal(w.state().skipped, true);
});

test('activating removes every other cache and takes the open pages', async () => {
  const w = worker();
  await w.lifecycle('install');
  w.stores.set('erp-console-shell-v0', new Map());
  await w.lifecycle('activate');
  assert.deepEqual([...w.stores.keys()].sort(), ['erp-console-assets-v1', 'erp-console-shell-v1']);
  assert.equal(w.state().claimed, true);
});

test('nothing but a GET of its own page or files is touched: the edge, a write, any other path pass by', async () => {
  const w = worker();
  await w.lifecycle('install');
  w.net.asked.length = 0;
  assert.equal(await w.request(`${EDGE}/session`), undefined);
  assert.equal(await w.request(`${EDGE}/items`, 'POST'), undefined);
  assert.equal(await w.request(`${EDGE}/sign-in`, 'POST', 'navigate'), undefined);
  assert.equal(await w.request(`${ORIGIN}/assets/index-a.js`, 'POST'), undefined);
  assert.equal(await w.request(`${ORIGIN}/functions/v1/session`), undefined);
  assert.equal(await w.request(`${ORIGIN}/sw.js`), undefined);
  assert.equal(await w.request(`${ORIGIN}/assets/index-a.js?v=2`), undefined);
  assert.deepEqual(w.net.asked, []);
  // And nothing it passed by was kept.
  assert.deepEqual(w.kept('erp-console-assets-v1').filter((p) => !p.startsWith('/assets/')), []);
});

test('the page is asked of the network first; without one, the kept page opens', async () => {
  const w = worker();
  await w.lifecycle('install');
  w.net.asked.length = 0;
  const online = await w.request(`${ORIGIN}/#items`, 'GET', 'navigate');
  assert.equal(await online!.text(), html('a'));
  assert.deepEqual(w.net.asked, ['/']);
  w.net.up = false;
  const offline = await w.request(`${ORIGIN}/#stock`, 'GET', 'navigate');
  assert.equal(offline!.status, 200);
  assert.equal(await offline!.text(), html('a'));
});

test('without a connection and nothing kept, the browser shows its own error', async () => {
  const w = worker();
  w.net.up = false;
  const r = await w.request(`${ORIGIN}/`, 'GET', 'navigate');
  assert.equal(r!.type, 'error');
});

test('a kept file is served without asking; a file not kept is fetched and kept; a failure is not kept', async () => {
  const w = worker();
  await w.lifecycle('install');
  w.net.asked.length = 0;
  w.net.up = false;
  const js = await w.request(`${ORIGIN}/assets/index-a.js`);
  assert.equal(await js!.text(), 'const m="/assets/mark-a.svg";');
  assert.deepEqual(w.net.asked, []);
  w.net.up = true;
  w.net.site['/assets/late.png'] = { body: 'png', type: 'image/png' };
  await w.request(`${ORIGIN}/assets/late.png`);
  assert.ok(w.kept('erp-console-assets-v1').includes('/assets/late.png'));
  const missing = await w.request(`${ORIGIN}/assets/gone.js`);
  assert.equal(missing!.status, 404);
  assert.ok(!w.kept('erp-console-assets-v1').includes('/assets/gone.js'));
});

test('a new build replaces the old one whole, once every file of it has arrived', async () => {
  const w = worker();
  await w.lifecycle('install');
  w.net.site = site('b');
  const r = await w.request(`${ORIGIN}/`, 'GET', 'navigate');
  assert.equal(await r!.text(), html('b'));
  assert.deepEqual(w.kept('erp-console-assets-v1'), [
    '/assets/font-b.woff2', '/assets/index-b.css', '/assets/index-b.js', '/assets/mark-b.svg',
  ]);
  w.net.up = false;
  assert.equal(await (await w.request(`${ORIGIN}/`, 'GET', 'navigate'))!.text(), html('b'));
});

test('a new build with a file that does not arrive leaves the old build whole', async () => {
  const w = worker();
  await w.lifecycle('install');
  w.net.site = site('c');
  delete w.net.site['/assets/font-c.woff2'];
  await w.request(`${ORIGIN}/`, 'GET', 'navigate');
  assert.deepEqual(w.kept('erp-console-assets-v1'), [
    '/assets/font-a.woff2', '/assets/index-a.css', '/assets/index-a.js', '/assets/mark-a.svg',
  ]);
  w.net.up = false;
  assert.equal(await (await w.request(`${ORIGIN}/`, 'GET', 'navigate'))!.text(), html('a'));
});

test('the same page again fetches no files', async () => {
  const w = worker();
  await w.lifecycle('install');
  w.net.asked.length = 0;
  await w.request(`${ORIGIN}/`, 'GET', 'navigate');
  assert.deepEqual(w.net.asked, ['/']);
});

test('a page that is not HTML, or not a success, is never kept', async () => {
  const w = worker();
  await w.lifecycle('install');
  w.net.site = { '/': { body: 'down for maintenance', type: 'text/html', status: 503 } };
  await w.request(`${ORIGIN}/`, 'GET', 'navigate');
  w.net.site = { '/': { body: '{"status":"x"}', type: 'application/json' } };
  await w.request(`${ORIGIN}/`, 'GET', 'navigate');
  w.net.up = false;
  assert.equal(await (await w.request(`${ORIGIN}/`, 'GET', 'navigate'))!.text(), html('a'));
});

test('a new build that storage refuses halfway leaves the old build, and the page naming it, whole', async () => {
  const w = worker();
  await w.lifecycle('install');
  w.net.site = site('d');
  w.storage.refuses = (key) => key === '/assets/mark-d.svg';
  const r = await w.request(`${ORIGIN}/`, 'GET', 'navigate');
  assert.equal(await r!.text(), html('d'), 'the page is still answered');
  assert.deepEqual(w.kept('erp-console-assets-v1'), [
    '/assets/font-a.woff2', '/assets/index-a.css', '/assets/index-a.js', '/assets/mark-a.svg',
  ]);
  assert.ok(!w.stores.has('erp-console-assets-next'), 'the half-written build is dropped');
  w.net.up = false;
  assert.equal(await (await w.request(`${ORIGIN}/`, 'GET', 'navigate'))!.text(), html('a'));
  assert.equal(await (await w.request(`${ORIGIN}/assets/mark-a.svg`))!.text(), '<svg/>');
});

test('a file that arrived is served even when storage refuses to keep it', async () => {
  const w = worker();
  w.storage.refuses = () => true;
  w.net.site['/assets/late.js'] = { body: 'late', type: 'text/javascript' };
  const r = await w.request(`${ORIGIN}/assets/late.js`);
  assert.equal(r!.status, 200);
  assert.equal(await r!.text(), 'late');
  assert.deepEqual(w.kept('erp-console-assets-v1'), []);
});
