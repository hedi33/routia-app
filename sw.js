/* ROUTIA — service worker : l'app s'ouvre même sans réseau.
   Change VERSION à chaque mise en ligne pour forcer la mise à jour. */
const VERSION = 'routia-v10.33';
const SHELL = ['./', 'index.html', 'theme-d.css', 'theme-d.js', 'fonts.css', 'fonts/barlow-latin-500-normal.woff2', 'fonts/barlow-latin-600-normal.woff2', 'fonts/barlow-latin-700-normal.woff2', 'fonts/barlow-condensed-latin-600-normal.woff2', 'fonts/barlow-condensed-latin-700-normal.woff2', 'fonts/barlow-condensed-latin-800-normal.woff2', 'config.js', 'common.js', 'metiers.js', 'auth.js', 'data.js', 'avis.js', 'rse.js', 'infractions.js', 'pay.js', 'auto.js', 'card.js', 'tachy.html', 'notif.js', 'fuel.js', 'tomtom.js', 'spots.js',
  'stats.html', 'chrono.html', 'paie.html', 'chrono-mini.html', 'alertes.html', 'mission.html', 'carburant.html', 'services.html', 'carte.html', 'itineraire.html',
  'agents.html', 'agents-data.js', 'sante.html', 'communaute.html', 'sources.html', 'cgu.html', 'legal.js', 'manifest.json', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/badge.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== 'routia-meta').map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

/* Réseau d'abord pour nos fichiers (toujours la dernière version), cache si hors ligne.
   Les autres sites (API, pages Netlify intégrées) ne passent pas par le cache. */
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then(r => { const copy = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request).then(r => r || caches.match('index.html')))
  );
});

/* v7.0 : boutons rapides de la notification du chrono (Repos, Travail, Conduite, Pause), même appli fermée.
   Le changement est noté avec l'heure du clic ; l'appli l'applique dès qu'elle tourne. */
const MODE_LBL = { drive: ['🚛', 'Conduite'], work: ['⚒️', 'Travail'], pause: ['☕', 'Pause'], rest: ['😴', 'Repos'], dispo: ['⏳', 'Dispo'] };
const REST_H = { '11': 11, '9': 9, '24': 24, '45': 45 };
const two = n => String(n).padStart(2, '0');
const hhmm = ms => { const d = new Date(ms); return two(d.getHours()) + 'h' + two(d.getMinutes()); };
async function quickMode(mode, at) {
  const c = await caches.open('routia-meta');
  await c.put('/__pending', new Response(JSON.stringify({ mode, at })));
  let meta = {}; try { meta = await (await c.match('/__meta')).json(); } catch (err) {}
  (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).forEach(w => w.postMessage({ routia: 'pending' }));
  // Alertes du serveur : on remplace le planning (repos et pause : heures connues ; conduite : recalculée à l'ouverture)
  const jobs = [], seg = Math.round(at / 60000);
  let body = 'Depuis ' + hhmm(at) + '. Ouvre ROUTIA pour le détail.';
  if (mode === 'rest') {
    const k = REST_H[meta.restType] ? meta.restType : '11', h = REST_H[k], end = at + h * 3600000;
    body = 'Depuis ' + hhmm(at) + ' · reprise possible à ' + hhmm(end) + ' (' + h + 'h)';
    jobs.push({ key: 'r' + k + ':' + seg + ':30', due: end - 1800000, title: '⏰ Reprise possible dans 30 min', body: 'Tu pourras repartir à ' + hhmm(end) + '.', tag: 'routia-rest' },
              { key: 'r' + k + ':' + seg + ':0', due: end, title: '✅ Repos terminé : tu peux repartir', body: 'Repos de ' + h + 'h fait.', tag: 'routia-rest' });
  }
  if (mode === 'pause') {
    body = 'Depuis ' + hhmm(at) + ' · pause validée à ' + hhmm(at + 45 * 60000);
    jobs.push({ key: 'p15:' + seg, due: at + 15 * 60000, title: '☕ 15 min de pause faites', body: 'Encore 30 min pour valider ta pause (maintenant ou plus tard).', tag: 'routia-pause' },
              { key: 'p45:' + seg, due: at + 45 * 60000, title: '✅ Pause de 45 min faite', body: 'Ta conduite continue repart à zéro : tu peux repartir.', tag: 'routia-pause' });
  }
  if (meta.device) { try { await fetch(PUSH_URL + '/schedule', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device: meta.device, jobs }) }); } catch (err) {} }
  const n = Math.max(2, Math.min(3, (self.Notification && Notification.maxActions) || 2));
  const L = MODE_LBL[mode] || ['', mode];
  await self.registration.showNotification(L[0] + ' ' + L[1] + ' en cours', { body, tag: 'routia-status', renotify: false, silent: true,
    requireInteraction: true, timestamp: at, icon: 'icons/icon-192.png', badge: 'icons/badge.png',
    actions: ['rest', 'work', 'drive', 'pause'].filter(m => m !== mode).slice(0, n).map(m => ({ action: 'mode:' + m, title: MODE_LBL[m].join(' ') })),
    data: { open: 'chrono', status: true } });
}

/* Appui sur une notification : bouton rapide, ou ouverture de ROUTIA sur l'onglet Chrono */
self.addEventListener('notificationclick', e => {
  if (e.action && e.action.startsWith('mode:')) { e.waitUntil(quickMode(e.action.slice(5), Date.now())); return; }
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const c = list.find(w => 'focus' in w);
    if (c) { c.postMessage({ routia: 'open-chrono' }); return c.focus(); }
    return self.clients.openWindow('./');
  }));
});

/* v6.9 : alerte du chrono envoyée par le serveur routia-push (même appli fermée).
   Le serveur réveille le téléphone sans contenu ; on va chercher le texte des alertes. */
const PUSH_URL = 'https://routia-push.rabhihedi3.workers.dev';
self.addEventListener('push', e => {
  e.waitUntil((async () => {
    let jobs = [];
    try {
      const sub = await self.registration.pushManager.getSubscription();
      if (sub) {
        const r = await fetch(PUSH_URL + '/inbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }) });
        jobs = (await r.json()).jobs || [];
      }
    } catch (err) {}
    if (!jobs.length) jobs = [{ title: 'ROUTIA — Chrono', body: 'Ouvre ROUTIA pour voir ton chrono.', tag: 'routia-alert' }];
    for (const j of jobs) {
      await self.registration.showNotification(j.title, { body: j.body, tag: j.tag || 'routia-alert', renotify: true,
        icon: 'icons/icon-192.png', badge: 'icons/badge.png', vibrate: [300, 150, 300], data: { open: 'chrono' } });
    }
  })());
});
