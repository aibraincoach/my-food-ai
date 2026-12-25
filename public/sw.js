importScripts("/build.js");
const SHELL_CACHE = "my-food-ai-shell-v4";
// Retire the previous media cache, which had no durable logout tombstones.
const MEDIA_CACHE = "mfa-media-v3";
const CONTROL_CACHE = "mfa-media-control-v1";
const CONTROL_URL = new URL("/__mfa_media_control__", self.location.origin).href;
const MAX_MEDIA = 300;
const LOCALE_URL = new URL('/__mfa_locale__', self.location.origin).href;
// Which shell files each version uses: {active: [newest first], installed: [not active yet], unknown: an older worker kept no list}.
const SHELL_FILES_URL = new URL('/__mfa_shell_files__', self.location.origin).href;
const clientLocales = new Map();
let localeWrites = Promise.resolve();
async function localizedKey(event, path='/shell') {
  let locale = clientLocales.get(event.clientId);
  if (!locale) {
    const saved = await (await caches.open(CONTROL_CACHE)).match(LOCALE_URL);
    const value = saved ? await saved.text() : null;
    if (value === 'en' || value === 'ja') locale = value;
  }
  // Until a document has reported its resolved locale, use the network.
  // The worker cannot read the HttpOnly choice cookie and must not guess.
  return locale ? path+'?lang=' + locale : null;
}
const PUBLIC_DOCUMENTS=['/?lang=en','/?lang=ja','/welcome?lang=en','/welcome?lang=ja','/shell?lang=en','/shell?lang=ja'];
const PUBLIC_ASSET = /^\/_next\/static\/(?:immutable\/)?(?:chunks|media)\//;
// Cache only the public hashed files named by the anonymous shell. Flight
// references omit /_next/, while script/link attributes include it.
function shellAssets(html) {
  const matches = html.matchAll(/["']((?:(?:https?:)?\/\/[^/"'\\\s]+)?\/_next\/static\/(?:immutable\/)?(?:chunks|media)\/[a-zA-Z0-9._/-]+\.(?:js|css|woff2?)\b|static\/(?:immutable\/)?(?:chunks|media)\/[a-zA-Z0-9._/-]+\.(?:js|css|woff2?)\b)/g);
  const urls = new Set();
  for (const [, value] of matches) {
    if (value.includes('/../')) continue;
    const url = new URL(value.startsWith('static/') ? '/_next/' + value : value, self.location.origin);
    if (url.origin === self.location.origin && PUBLIC_ASSET.test(url.pathname) && !url.search) urls.add(url.href);
    if (urls.size === 64) break;
  }
  return [...urls];
}
async function putDecoded(cache, key, response) {
  const headers = new Headers(response.headers);
  headers.delete('content-encoding'); headers.delete('content-length');
  await cache.put(key, new Response(await response.arrayBuffer(), {status: response.status, statusText: response.statusText, headers}));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let mediaGeneration = 0;
let logoutGeneration = 0;
let disabledImmediately = false;
let mediaWrites = Promise.resolve();
let controlWrites = Promise.resolve();
const clientEpochs = new Map();
const navigationEpochs = new Map();
const bindingWaiters = new Set();
const freshControl = () => ({mode: "uninitialized", epoch: null, userId: null, blocked: [], locked: false});
const notifyBindings = () => { for (const notify of [...bindingWaiters]) notify(); };

const control = (async () => {
  try {
    const cache = await caches.open(CONTROL_CACHE);
    const response = await cache.match(CONTROL_URL);
    if (!response) {
      // Missing authorization metadata alongside private bytes is ambiguous.
      const names = await caches.keys();
      if (names.includes(MEDIA_CACHE) && (await (await caches.open(MEDIA_CACHE)).keys()).length) return {...freshControl(), mode: "disabled", locked: true};
      return freshControl();
    }
    const value = await response.json();
    if (!["uninitialized", "active", "disabled"].includes(value.mode) || !Array.isArray(value.blocked) || value.blocked.length > 256 || !value.blocked.every(id => typeof id === "string" && UUID.test(id)) || typeof value.locked !== "boolean" || (value.mode === "active" && (!UUID.test(value.epoch) || !UUID.test(value.userId)))) throw Error("Invalid media session metadata");
    return value;
  } catch { return {...freshControl(), mode: "disabled", locked: true}; }
})();
async function persistControl(state) {
  try {
    await (await caches.open(CONTROL_CACHE)).put(CONTROL_URL, new Response(JSON.stringify(state), {headers: {"Content-Type": "application/json"}}));
  } catch {
    state.mode = "disabled"; state.locked = true; disabledImmediately = true;
    clientEpochs.clear(); notifyBindings();
    throw Error("Private media authorization could not be persisted");
  }
}
function controlOperation(fn) {
  const operation = controlWrites.catch(() => {}).then(async () => fn(await control));
  controlWrites = operation.catch(() => {});
  return operation;
}
function addBlocked(state, values) {
  if (!Array.isArray(values) || !values.every(id => typeof id === "string" && UUID.test(id))) {state.locked = true; return;}
  state.blocked = [...new Set([...state.blocked, ...values])];
  if (state.blocked.length > 256) state.locked = true;
}
async function disableMedia(state, data = {}) {
  state.mode = "disabled";
  addBlocked(state, [...(state.epoch ? [state.epoch] : []), ...(UUID.test(data.epoch) ? [data.epoch] : []), ...(Array.isArray(data.blocked) ? data.blocked : [])]);
  state.locked ||= Boolean(data.locked);
  await persistControl(state);
  // Persist the tombstone first; a worker restart must stay disabled even while
  // a previously started Cache.put is finishing.
  await mediaWrites.catch(() => {});
  await caches.delete(MEDIA_CACHE);
}

async function shellFiles() {
  try { return await (await (await caches.open(CONTROL_CACHE)).match(SHELL_FILES_URL))?.json() ?? null; } catch { return null; }
}
async function saveShellFiles(known) {
  await (await caches.open(CONTROL_CACHE)).put(SHELL_FILES_URL, new Response(JSON.stringify(known), {headers: {"Content-Type": "application/json"}}));
}
// Keep the files of this version and of the two that ran before it: a page
// opened before an update runs on the older ones until it reloads. A version
// that was installed but never ran doesn't count as one of them.
async function clearShellFiles() {
  const known = await shellFiles();
  const own = known && [...known.installed, ...known.active].find(version => version.build === self.BUILD);
  if (!own) return;
  known.active = [own, ...known.active.filter(version => version.build !== self.BUILD)].slice(0, 3);
  known.installed = known.installed.filter(version => version.build !== self.BUILD);
  if (known.active.length === 3) known.unknown = false;
  await saveShellFiles(known);
  if (known.unknown) return;
  const keep = new Set([...known.active, ...known.installed].flatMap(version => version.files)), cache = await caches.open(SHELL_CACHE);
  for (const request of await cache.keys()) if (!keep.has(request.url)) await cache.delete(request);
}
self.addEventListener("install", event => {
  const updating = Boolean(self.registration.active);
  self.skipWaiting();
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    let shell = "";
    for (const path of [...PUBLIC_DOCUMENTS, "/manifest.webmanifest"]) {
      const response = await fetch(new Request(new URL(path, self.location.origin), {credentials: "omit", cache: "reload"}));
      if (!response.ok) throw Error("App shell could not be cached.");
      if (path.includes("?lang=")) shell += await response.clone().text();
      // Persist update identity in an existing public cache entry: a worker
      // can restart between install and activate, losing every global variable.
      if (path === "/manifest.webmanifest") {
        const headers = new Headers(response.headers);
        headers.set("x-mfa-update-build", updating ? self.BUILD : "");
        await putDecoded(cache, path, new Response(response.body, {status: response.status, statusText: response.statusText, headers}));
      } else await putDecoded(cache, path, response);
    }
    // The first fallback must not download a new client bundle before showing
    // the last feed. No authenticated HTML, API result or private media enters
    // this public cache; a failed optional asset retains the normal network path.
    const named = shellAssets(shell), onDemand = new Set();
    const store = async (url, scan) => {
      const response = await fetch(new Request(url, {credentials: "omit", cache: "force-cache"}));
      const policy = response.headers.get("cache-control") ?? "";
      if (!response.ok || !/\bpublic\b/i.test(policy) || !/\bimmutable\b/i.test(policy) || /\bprivate\b|no-store/i.test(policy)) return;
      // A shell script names the files it fetches on demand (the capture sheet)
      // as "static/chunks/…", the same form a Flight reference has.
      if (scan && new URL(url).pathname.endsWith(".js")) for (const next of shellAssets(await response.clone().text())) if (!named.includes(next) && onDemand.size < 16) onDemand.add(next);
      await putDecoded(cache, url, response);
    };
    await Promise.allSettled(named.map(url => store(url, true)));
    await Promise.allSettled([...onDemand].map(url => store(url, false)));
    // Pages open on the running version still fetch its files on demand, so
    // nothing is deleted here; activation clears what no recent version uses.
    const known = await shellFiles() ?? {active: [], installed: [], unknown: updating};
    const files = [...PUBLIC_DOCUMENTS, "/manifest.webmanifest"].map(path => new URL(path, self.location.origin).href).concat(named, [...onDemand]);
    known.installed = [{build: self.BUILD, files}, ...known.installed.filter(version => version.build !== self.BUILD)].slice(0, 2);
    await saveShellFiles(known);
  })());
});
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => ![SHELL_CACHE, MEDIA_CACHE, CONTROL_CACHE].includes(name)).map(name => caches.delete(name)));
    await self.clients.claim();
    try { await clearShellFiles(); } catch { /* Old files stay until the next update. */ }
    // Never await a navigation during activation: its fetch waits for activation.
    // Let the page choose a safe point after the worker is fully active.
    // First installation leaves the current page alone.
    const manifest = await (await caches.open(SHELL_CACHE)).match("/manifest.webmanifest");
    if (manifest?.headers.get("x-mfa-update-build") === self.BUILD) for (const client of await self.clients.matchAll({type: "window"})) {
      if (new URL(client.url).origin === self.location.origin) client.postMessage({type: 'app-update-ready', build: self.BUILD});
    }
  })());
});
function authorizeClient(data, sourceId) {
  const requestedGeneration = mediaGeneration;
  return controlOperation(async state => {
      if (requestedGeneration !== mediaGeneration) return false;
      addBlocked(state, data.blocked);
      state.locked ||= Boolean(data.locked);
      if (!sourceId || !UUID.test(data.epoch) || !UUID.test(data.userId) || state.locked || state.blocked.includes(data.epoch)) {
        if (state.locked || state.blocked.includes(state.epoch)) {
          mediaGeneration++; disabledImmediately = true; clientEpochs.clear(); notifyBindings();
          await disableMedia(state, data);
        }
        return false;
      }
      const same = state.mode === "active" && state.epoch === data.epoch && state.userId === data.userId;
      const bootstrap = state.mode === "uninitialized" && !state.blocked.length;
      const newSession = ["SIGNED_IN", "NEW_SESSION"].includes(data.transition);
      if (!same && !bootstrap && !newSession) return false;
      if (!same && !bootstrap) {
        mediaGeneration++; disabledImmediately = true; clientEpochs.clear(); notifyBindings();
        await disableMedia(state);
      }
      state.mode = "active"; state.epoch = data.epoch; state.userId = data.userId;
      const activatedGeneration = mediaGeneration;
      await persistControl(state);
      // A logout arriving while this authorization was being persisted wins.
      if (activatedGeneration !== mediaGeneration) return false;
      clientEpochs.set(sourceId, {epoch: data.epoch, userId: data.userId});
      disabledImmediately = false; notifyBindings();
      return true;
  });
}
async function navigationSession(event, response) {
  const epoch = response.headers.get("x-mfa-media-session"), userId = response.headers.get("x-mfa-media-user");
  const clientId = event.resultingClientId || event.clientId;
  if (!clientId || !UUID.test(epoch) || !UUID.test(userId)) return;
  navigationEpochs.set(clientId, {epoch, userId});
  const state = await control;
  if (!disabledImmediately && !state.locked && state.mode === "active" && state.epoch === epoch && state.userId === userId && !state.blocked.includes(epoch)) {
    clientEpochs.set(clientId, {epoch, userId}); notifyBindings(); return;
  }
  await authorizeClient({epoch, userId, transition: "SIGNED_IN", blocked: [], locked: false}, clientId);
}

self.addEventListener("message", event => {
  const data = event.data;
  if (data?.type === 'app-locale') {
    if ((data.locale !== 'en' && data.locale !== 'ja') || !event.source?.id) return;
    // One device preference only, no account id, field text or private data.
    // Serialize writes so the last reported language survives worker restarts.
    clientLocales.set(event.source.id, data.locale);
    const persist = localeWrites.catch(() => {}).then(async () => {
      await (await caches.open(CONTROL_CACHE)).put(LOCALE_URL, new Response(data.locale));
    });
    localeWrites = persist;
    event.waitUntil(persist.then(() => event.ports?.[0]?.postMessage({type: 'app-locale-saved', locale: data.locale}), () => event.ports?.[0]?.postMessage({type: 'app-locale-failed'})));
  } else if (data?.type === "clear-media") {
    // This synchronous barrier also rejects requests beginning AFTER logout.
    mediaGeneration++; logoutGeneration++; disabledImmediately = true; clientEpochs.clear(); navigationEpochs.clear(); notifyBindings();
    event.waitUntil(controlOperation(async state => {
      await disableMedia(state, data);
      event.ports?.[0]?.postMessage({type: "media-cleared"});
    }));
  } else if (data?.type === "media-no-session") {
    mediaGeneration++; logoutGeneration++; disabledImmediately = true; clientEpochs.clear(); navigationEpochs.clear(); notifyBindings();
    event.waitUntil(controlOperation(async state => {
      if (state.mode === "uninitialized" && !state.blocked.length && !state.locked) return;
      await disableMedia(state);
    }));
  } else if (data?.type === "media-session") {
    event.waitUntil(authorizeClient(data, event.source?.id).then(accepted => {
      if (accepted) event.ports?.[0]?.postMessage({type: "media-session-accepted"});
    }));
  }
});

function mediaOwner(request) {
  try {
    if (request.method !== "GET") return null;
    const url = new URL(request.url);
    const resized = url.pathname.match(/^\/api\/media\/feed\/([^/]+)\/([^/]+)\/([^/]+)\/sharp-v2-(?:320|640|1080|1200|1600)\.webp$/);
    if (resized) return url.origin === self.location.origin && !url.search && resized.slice(1).every(value => UUID.test(value)) ? resized[1] : null;
    if (!/^https?:$/.test(url.protocol) || !url.pathname.endsWith(".feed.jpg")) return null;
    const marker = "/storage/v1/object/sign/media/", index = url.pathname.indexOf(marker);
    if (index < 0) return null;
    const owner = decodeURIComponent(url.pathname.slice(index + marker.length).split("/")[0]);
    return UUID.test(owner) ? owner : null;
  } catch { return null; }
}
async function eligible(clientId, request, generation) {
  const state = await control;
  const identity = clientEpochs.get(clientId);
  return !disabledImmediately && generation === mediaGeneration && !state.locked && state.mode === "active" && identity?.epoch === state.epoch && identity.userId === state.userId && mediaOwner(request) === state.userId;
}
async function writable(clientId, request, context) {
  const state = await control, identity = clientEpochs.get(clientId);
  if (context.logout !== logoutGeneration || state.locked || state.mode !== "active" || disabledImmediately) return false;
  return identity?.epoch === state.epoch && identity.userId === state.userId && mediaOwner(request) === state.userId
    && (context.identity ? identity.epoch === context.identity.epoch && identity.userId === context.identity.userId : context.bootstrap);
}
async function waitForBinding(clientId, request, context) {
  const until = Date.now() + 15000;
  for (;;) {
    if (await writable(clientId, request, context)) return true;
    const state = await control, identity = clientEpochs.get(clientId);
    if (context.logout !== logoutGeneration || state.locked || Date.now() >= until
      || (!context.identity && !context.bootstrap) || state.blocked.includes(context.identity?.epoch)
      || (identity && context.identity && identity.epoch !== context.identity.epoch)) return false;
    await new Promise(resolve => {
      const done = () => {clearTimeout(timer); bindingWaiters.delete(done); resolve();};
      const timer = setTimeout(done, Math.max(0, until - Date.now()));
      bindingWaiters.add(done);
    });
  }
}
async function feedImage(event, generation) {
  const request = event.request, url = new URL(request.url), key = url.origin + url.pathname;
  const logout = logoutGeneration, state = await control;
  const context = {logout, identity: clientEpochs.get(event.clientId) || navigationEpochs.get(event.clientId), bootstrap: state.mode === "uninitialized" && !state.locked};
  let cache;
  if (await eligible(event.clientId, request, generation)) {
    try {
      cache = await caches.open(MEDIA_CACHE);
      const cached = await cache.match(key);
      if (cached && await eligible(event.clientId, request, generation)) return cached;
    } catch { /* Storage failure cannot prevent a network image. */ }
  }
  // Logout clears Cache API entries, but cannot erase the browser HTTP cache.
  // Unbound, foreign and logged-out clients must reauthenticate at the origin
  // instead of receiving a year-fresh private response from that second cache.
  const response = await fetch(request, await eligible(event.clientId, request, generation) ? undefined : {cache: "no-store"});
  if (response.status === 200 && response.type !== "opaque") {
    const copy = response.clone();
    const persistence = waitForBinding(event.clientId, request, context).then(allowed => {
      if (!allowed) return;
      // Waiting for first hydration is outside the serialized I/O queue, so an
      // unregistered background tab cannot hold up an authenticated tab's writes.
      mediaWrites = mediaWrites.catch(() => {}).then(async () => {
        const target = cache || await caches.open(MEDIA_CACHE);
        if (!await writable(event.clientId, request, context)) return;
        await target.put(key, copy);
        const keys = await target.keys();
        await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_MEDIA)).map(old => target.delete(old)));
      }).catch(() => {});
      return mediaWrites;
    });
    event.waitUntil(persistence);
  }
  return response;
}
self.addEventListener("fetch", event => {
  const publicUrl = new URL(event.request.url);
  if (event.request.method === "GET" && publicUrl.origin === self.location.origin && PUBLIC_ASSET.test(publicUrl.pathname) && !publicUrl.search) {
    event.respondWith((async () => (await (await caches.open(SHELL_CACHE)).match(publicUrl.href)) || fetch(event.request))());
    return;
  }
  if (mediaOwner(event.request)) {
    event.respondWith(feedImage(event, mediaGeneration));
    return;
  }
  const sameOrigin = new URL(event.request.url).origin === self.location.origin;
  const navUrl = new URL(event.request.url);
  if (event.request.mode === "navigate" && navUrl.origin === self.location.origin && navUrl.pathname === "/" && !navUrl.searchParams.has("_")) {
    event.respondWith((async () => {
      const network = fetch(event.request).then(response => {
        if (response.ok) event.waitUntil(navigationSession(event, response).catch(() => {}));
        return response;
      });
      const timer = new Promise(resolve => setTimeout(() => resolve(null), 1500));
      const first = await Promise.race([network.catch(() => null), timer]);
      if (first) return first;
      const state = await control;
      const localeKey = await localizedKey(event);
      const shell = localeKey && !disabledImmediately && !state.locked && state.mode === "active" ? await (await caches.open(SHELL_CACHE)).match(localeKey) : null;
      if (shell && !disabledImmediately && state.mode === "active") { event.waitUntil(network.catch(() => {})); return shell; }
      try { return await network; } catch {
        // No matching localized shell: a failed network stays a failed network,
        // never an anonymous document cached in a different language.
        const anonymousKey=await localizedKey(event,'/');
        return anonymousKey ? (await (await caches.open(SHELL_CACHE)).match(anonymousKey)) || Response.error() : Response.error();
      }
    })());
    return;
  }
  const rsc = event.request.method === "GET" && sameOrigin && event.request.headers?.get("RSC") === "1";
  if (event.request.mode !== "navigate" && !rsc) return;
  event.respondWith((async () => {
    try {
      const response = await fetch(event.request);
      // Same-origin middleware validated these UUIDs. Register before image
      // eligibility checks, but never make HTML delivery wait on cache I/O.
      if (response.ok && new URL(event.request.url).origin === self.location.origin) event.waitUntil(navigationSession(event, response).catch(() => {}));
      return response;
    } catch {
      // Anonymous Welcome never borrows the other language's public document.
      if(event.request.mode==='navigate' && navUrl.pathname==='/welcome') {
        const key=await localizedKey(event,'/welcome');
        return key ? (await (await caches.open(SHELL_CACHE)).match(key)) || Response.error() : Response.error();
      }
      return Response.error();
    }
  })());
});

self.addEventListener("push", (event) => {
  let payload;
  try { payload = event.data?.json(); } catch { return; }
  // #1810: a grouping question names no food; tap opens the question.
  if (payload?.kind === "meal-group-question" && /^[0-9a-f-]{36}$/i.test(payload.anchorPostId || "")) {
    event.waitUntil((async () => {
      await self.registration.showNotification(payload.title || "Make them one meal?", {
        body: typeof payload.body === "string" && payload.body ? payload.body : undefined,
        icon: "/icons/icon-192.png", tag: `meal-group:${payload.anchorPostId}`,
        data: { kind: "meal-group-question", anchorPostId: payload.anchorPostId },
      });
    })());
    return;
  }
  // #2018: a follow request. Phones without buttons ignore the actions. Most show only two: then following back is offered, and a plain approval is a tap away
  // in the app.
  if (payload?.kind === "follow-request" && typeof payload.handle === "string" && typeof payload.title === "string" && typeof payload.for === "string") {
    const plain = { action: "approve", title: payload.approve }, decline = { action: "decline", title: payload.decline };
    const back = payload.approveBack ? { action: "approve-back", title: payload.approveBack } : null;
    const three = (self.Notification?.maxActions ?? 2) >= 3;
    event.waitUntil(self.registration.showNotification(payload.title, {
      body: typeof payload.body === "string" ? payload.body : undefined,
      icon: "/icons/icon-192.png", tag: `follow:${payload.handle}`,
      actions: back ? (three ? [back, plain, decline] : [back, decline]) : [plain, decline],
      data: { kind: "follow-request", handle: payload.handle, for: payload.for },
    }));
    return;
  }
  if (!payload || !/^[0-9a-f-]{36}$/i.test(payload.postId)) return;
  // #1468: a second action where the phone shows notification actions; the
  // lock-screen text stays exactly what #1465 sends (no extra numbers).
  const ja = String((self.navigator && self.navigator.language) || "en").toLowerCase().startsWith("ja");
  event.waitUntil(self.registration.showNotification(payload.title || "Your meal is ready", {
    body: typeof payload.body === "string" ? payload.body : undefined,
    image: typeof payload.image === "string" ? payload.image : undefined,
    icon: "/icons/icon-192.png", tag: `meal:${payload.postId}`,
    actions: [
      { action: "open", title: ja ? "開く" : "Open" },
      { action: "report", title: ja ? "数値の間違いを報告" : "Report a wrong number" },
    ],
    data: { postId: payload.postId },
  }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  if (event.notification.data?.kind === "follow-request") {
    const { handle, for: person } = event.notification.data;
    event.waitUntil((async () => {
      // Home puts this request first, or says it was withdrawn; `for` keeps that from anyone else signed in on this phone.
      let path = `/?${new URLSearchParams({ asked: handle, for: person })}`;
      const answer = { approve: { action: "approve", follow_back: null }, "approve-back": { action: "approve", follow_back: "at_once" }, decline: { action: "decline" } }[event.action];
      if (answer) {
        // Answered as the person who was asked, or not at all: any refusal opens the app, which shows the request as it is.
        const answered = await fetch("/api/social/follow", {
          method: "POST", headers: { "Content-Type": "application/json", "X-Signed-In-As": person },
          body: JSON.stringify({ ...answer, handle }),
        }).then(async (response) => response.ok ? (await response.json()).result : null).catch(() => null);
        // Approved, but following back had become a request: Notifications shows what was done and what wasn't.
        if (answered === "approved_but_changed") path = "/notifications";
        else if (answered !== null && !["gone", "not_waiting"].includes(answered)) return;
      }
      const url = new URL(path, self.location.origin).href;
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const window of windows) {
        if (new URL(window.url).origin !== self.location.origin) continue;
        await window.navigate(url); await window.focus(); return;
      }
      await self.clients.openWindow(url);
    })());
    return;
  }
  const groupAnchor = event.notification.data?.kind === "meal-group-question" ? event.notification.data?.anchorPostId : null;
  const id = groupAnchor || event.notification.data?.postId;
  if (!/^[0-9a-f-]{36}$/i.test(id || "")) return;
  event.waitUntil((async () => {
    const query = groupAnchor ? "?mealGroup=1" : (event.action === "report" ? "?report=1" : "");
    const url = new URL(`/posts/${id}${query}`, self.location.origin).href;
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const window of windows) {
      if (new URL(window.url).origin !== self.location.origin) continue;
      await window.navigate(url); await window.focus(); return;
    }
    await self.clients.openWindow(url);
  })());
});
