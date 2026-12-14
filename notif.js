/* ═══════════════════════════════════════════════════════
   ROUTIA — Alertes du chrono sur l'écran du téléphone
   Chargé par index.html.

   v6.8 : alertes envoyées par l'appli quand elle est ouverte.
   v6.9 : alertes envoyées par le serveur routia-push (Cloudflare), même appli fermée.
     - À chaque changement du chrono, l'appli calcule les heures des prochaines alertes
       (pause dans 30 / 15 min, 4h30, fin de journée, pause validée, fin de repos…)
       et les envoie au serveur.
     - À l'heure dite, le serveur réveille le téléphone, qui affiche l'alerte.
     - Si le serveur ne répond pas, l'appli envoie elle-même les alertes quand elle est ouverte.
   Option : le chrono affiché en notification silencieuse, mise à jour chaque minute (appli ouverte).
   v7.0 : la notification du chrono reste dans la barre (heure de début qui avance toute seule)
     et porte des boutons rapides (Repos, Travail, Conduite, Pause) qui marchent même appli fermée :
     le service worker note le changement, et l'appli l'applique à l'heure du clic à sa prochaine ouverture.
   v7.1 : alertes amplitude (13h / 15h, RSE) et Code des transports : pause de 30 min avant 6h de travail,
     45 min avant 9h, pas plus de 6h de travail d'affilée, 12h de travail max par jour (10h si travail entre 0h et 5h).
═══════════════════════════════════════════════════════ */
(() => {
  const PUSH_URL = 'https://routia-push.rabhihedi3.workers.dev';
  const CFG = 'routia_notif', SENT = 'routia_notif_sent', DEV = 'routia_device', PUSH_OK = 'routia_push_ok';
  const pad = n => String(n).padStart(2, '0');
  const hm = s => { s = Math.max(0, Math.round(s)); return Math.floor(s / 3600) + 'h' + pad(Math.floor(s % 3600 / 60)); };
  const hhmm = ms => { const d = new Date(ms); return pad(d.getHours()) + 'h' + pad(d.getMinutes()); };
  const get = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } };
  const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const ub64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4)), c => c.charCodeAt(0));

  const cfg = () => Object.assign({ on: true, status: true }, get(CFG, {}));
  const setCfg = c => { put(CFG, Object.assign(cfg(), c)); check(true); };
  const perm = () => ('Notification' in window) ? Notification.permission : 'unsupported';
  const ready = () => perm() === 'granted' && cfg().on;
  const device = () => { let d = get(DEV, null); if (!d) { d = 'd' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36); put(DEV, d); } return d; };
  /* Le serveur a accepté le dernier planning il y a moins de 30 min */
  const pushActive = () => Date.now() - get(PUSH_OK, 0) < 30 * 60000;

  async function reg() { try { return navigator.serviceWorker && await navigator.serviceWorker.getRegistration(); } catch { return null; } }
  async function show(title, body, opts) {
    if (perm() !== 'granted') return false;
    const o = Object.assign({ body, icon: 'icons/icon-192.png', badge: 'icons/badge.png', tag: 'routia-alert',
      renotify: true, vibrate: [300, 150, 300], data: { open: 'chrono' } }, opts || {});
    const r = await reg();
    try { if (r) { await r.showNotification(title, o); return true; } } catch {}
    try { new Notification(title, o); return true; } catch {}
    return false;
  }
  /* Boutons rapides de la notification du chrono */
  const ACT = { drive: '🚛 Conduite', work: '⚒️ Travail', pause: '☕ Pause', rest: '😴 Repos' };
  const actionsFor = mode => {
    const n = Math.max(2, Math.min(3, (window.Notification && Notification.maxActions) || 2));
    return ['rest', 'work', 'drive', 'pause'].filter(m => m !== mode).slice(0, n).map(m => ({ action: 'mode:' + m, title: ACT[m] }));
  };
  /* Infos pour le service worker (appli fermée) : identifiant d'appareil et type de repos */
  let lastMeta = '';
  async function meta(s) {
    const m = JSON.stringify({ device: device(), restType: s.restType || '11' });
    if (m === lastMeta) return;
    try { const c = await caches.open('routia-meta'); await c.put('/__meta', new Response(m)); lastMeta = m; } catch {}
  }
  /* Changement fait depuis la notification : appliqué à l'heure du clic */
  let applying = false;
  async function applyPending() {
    if (applying || !window.RSE) return;
    applying = true;
    try {
      const c = await caches.open('routia-meta'), r = await c.match('/__pending');
      if (r) {
        const p = await r.json(); await c.delete('/__pending');
        if (p && RSE.MODES[p.mode]) { RSE.switchAt(p.mode, Math.min(Number(p.at) || Date.now(), Date.now()), 'manuel'); lastSig = null; lastStatus = ''; }
      }
    } catch {}
    applying = false;
  }

  async function clear(tag) { const r = await reg(); try { if (r) (await r.getNotifications({ tag })).forEach(n => n.close()); } catch {} }

  /* ── Planning des alertes à partir de l'état du chrono ── */
  function plan(s, T, now) {
    const J = [];
    const add = (key, due, title, body, tag) => J.push({ key, due: Math.round(due), title, body, tag: 'routia-' + tag });
    if (!s.running) return J;
    const start = RSE.liveStart(s), seg = Math.round(start / 60000);

    if (s.mode === 'drive') {
      const left = 4.5 * 3600 - T.continuous;
      const ck = 'c' + Math.round((now - T.continuous * 1000) / 600000);   // cycle de conduite continue
      add(ck + ':30', now + (left - 1800) * 1000, '⏱️ Pause dans 30 min', 'Conduite continue : 4h00 sur 4h30. Prévois ta pause de 45 min.', 'cont');
      add(ck + ':15', now + (left - 900) * 1000, '⚠️ Pause dans 15 min', 'Conduite continue : 4h15 sur 4h30. Trouve où t\'arrêter.', 'cont');
      add(ck + ':0', now + left * 1000, '🛑 4h30 de conduite atteintes', 'Pause obligatoire maintenant : 45 min (ou 15 + 30 min).', 'cont');

      const max = (T.extToday || T.extLeft > 0) ? 10 * 3600 : 9 * 3600;   // 10h si une extension est encore possible
      const dl = max - T.daily, dk = 'j' + new Date(now).toDateString().replace(/ /g, '') + max;
      add(dk + ':15', now + (dl - 900) * 1000, '⚠️ Fin de conduite du jour dans 15 min', 'Tu arrives à ' + hm(max - 900) + ' de conduite sur ' + hm(max) + ' aujourd\'hui.', 'day');
      add(dk + ':0', now + dl * 1000, '🛑 Conduite du jour terminée', hm(max) + ' de conduite aujourd\'hui : c\'est la limite.', 'day');

      const wl = 56 * 3600 - T.weekly, wk = 'w' + new Date(now - T.todayIdx * 86400000).toDateString().replace(/ /g, '');
      add(wk + ':54', now + (wl - 7200) * 1000, '⚠️ Plus que 2h de conduite cette semaine', '54h de conduite sur 56h cette semaine.', 'week');
      add(wk + ':56', now + wl * 1000, '🛑 Limite de la semaine atteinte', '56h de conduite cette semaine.', 'week');
      const bl = 90 * 3600 - T.biweekly;
      add(wk + ':b88', now + (bl - 7200) * 1000, '⚠️ Plus que 2h de conduite sur 2 semaines', '88h de conduite sur 90h (cette semaine + la précédente).', 'week');
      add(wk + ':b90', now + bl * 1000, '🛑 90h de conduite sur 2 semaines', 'Limite atteinte : plus de conduite avant lundi.', 'week');
    }
    if (s.mode === 'pause') {
      if (!s.split15) {
        add('p15:' + seg, start + 15 * 60000, '☕ 15 min de pause faites', 'Encore 30 min pour valider ta pause (maintenant ou plus tard).', 'pause');
        add('p45:' + seg, start + 45 * 60000, '✅ Pause de 45 min faite', 'Ta conduite continue repart à zéro : tu peux repartir.', 'pause');
      } else add('p30:' + seg, start + 30 * 60000, '✅ Pause de 30 min faite', 'Avec ta pause de 15 min d\'avant, ta pause est validée : tu peux repartir.', 'pause');
    }
    if (s.mode === 'rest' && RSE.restInfo) {
      const RI = RSE.restInfo(s), rk = 'r' + RI.key + ':' + seg;
      add(rk + ':30', RI.endAt - 30 * 60000, '⏰ Reprise possible dans 30 min', RI.label + ' : tu pourras repartir à ' + hhmm(RI.endAt) + '.', 'rest');
      add(rk + ':0', RI.endAt, '✅ Repos terminé : tu peux repartir', RI.label + ' de ' + RI.hours + 'h fait.', 'rest');
    }
    /* v7.1 : amplitude et temps de travail (conduite + travail) */
    if (s.mode !== 'rest' && RSE.shift) {
      const W = RSE.shift(s);
      if (W) {
        const sk = 'ct' + Math.round(W.start / 60000), A13 = W.start + 13 * 3600000, A15 = W.start + 15 * 3600000;
        add(sk + ':a13:30', A13 - 1800000, '⏱️ Amplitude : repos dans 30 min', 'Journée commencée à ' + hhmm(W.start) + '. Ton repos de 11h doit commencer avant ' + hhmm(A13) + '.', 'amp');
        add(sk + ':a13', A13, '🛑 13h d\'amplitude atteintes', 'Repos de 11h à commencer maintenant. Sinon repos réduit de 9h, au plus tard à ' + hhmm(A15) + ' (3 fois max entre deux repos hebdo).', 'amp');
        add(sk + ':a15:30', A15 - 1800000, '⚠️ Repos de 9h dans 30 min', '15h d\'amplitude à ' + hhmm(A15) + ' : ton repos réduit doit commencer avant.', 'amp');
        add(sk + ':a15', A15, '🛑 15h d\'amplitude : repos obligatoire', 'Commence ton repos journalier maintenant (9h minimum).', 'amp');
        if (s.mode === 'drive' || s.mode === 'work' || s.mode === 'dispo') {
          /* v8.1 : temps de service (conduite + travail + dispo), art. L3312-1, L3312-2 et R3312-51 du Code des transports */
          const at = sec => now + (sec - W.work) * 1000;
          if (W.pauseTot < 30 * 60) {
            add(sk + ':p6:15', at(5.75 * 3600), '⚠️ Pause de 30 min dans 15 min', '5h45 de service sans 30 min de pause. Avant 6h de service, prends 30 min de pause (en une fois ou 2 × 15 min).', 'work');
            add(sk + ':p6', at(6 * 3600), '🛑 6h de service : pause de 30 min obligatoire', 'Prends au moins 30 min de pause maintenant, en une fois ou en tranches de 15 min.', 'work');
          } else if (W.runStart) {
            const rk = sk + ':r' + Math.round(W.runStart / 60000), r = sec => now + (sec - W.run) * 1000;
            add(rk + ':15', r(5.75 * 3600), '⚠️ 6h de service d\'affilée dans 15 min', 'Pas plus de 6h de service sans pause : prévois au moins 15 min.', 'work');
            add(rk + ':0', r(6 * 3600), '🛑 6h de service d\'affilée', 'Pause obligatoire maintenant (au moins 15 min).', 'work');
          }
          if (W.pauseTot < 45 * 60) {
            const miss = hm(45 * 60 - W.pauseTot);
            add(sk + ':p9:15', at(8.75 * 3600), '⚠️ Pause avant 9h de service', 'Au-delà de 9h de service, il faut 45 min de pause au total. Il t\'en manque ' + miss + '.', 'work');
            add(sk + ':p9', at(9 * 3600), '🛑 9h de service : 45 min de pause obligatoires', 'Il te manque ' + miss + ' de pause.', 'work');
          }
          const max = W.night ? 10 * 3600 : 12 * 3600, mk = sk + ':m' + max / 3600;
          const why = W.night ? 'Tu as travaillé entre 0h et 5h : 10h de service max.' : '12h de service max par jour.';
          add(mk + ':60', at(max - 3600), '⏱️ Plus qu\'1h de service aujourd\'hui', why + ' Tu en es à ' + hm(max - 3600) + '.', 'work');
          add(mk + ':15', at(max - 900), '⚠️ Fin du service dans 15 min', why + ' Tu en es à ' + hm(max - 900) + ' : prépare ton arrêt.', 'work');
          add(mk + ':0', at(max), '🛑 ' + hm(max) + ' de service atteintes', why + ' Tu ne peux pas dépasser : arrête le travail maintenant.', 'work');
          /* v8.6 : temps de service de la semaine (R3312-50 : 56h / 52h / 48h selon la catégorie) */
          if (RSE.weekService) {
            const WS = RSE.weekService(s), WM = RSE.svcMax(), wsl = WM - WS, d0 = new Date(now); d0.setHours(0,0,0,0); d0.setDate(d0.getDate() - (d0.getDay() + 6) % 7);
            const sk2 = 'ws' + d0.toDateString().replace(/ /g, '') + (WM / 3600);
            add(sk2 + ':120', now + (wsl - 7200) * 1000, '⚠️ Plus que 2h de service cette semaine', hm(WM - 7200) + ' de service sur ' + hm(WM) + ' max cette semaine.', 'work');
            add(sk2 + ':0', now + wsl * 1000, '🛑 ' + hm(WM) + ' de service cette semaine', 'Limite hebdomadaire atteinte : tu ne peux plus travailler cette semaine.', 'work');
          }
        }
      }
    }
    return J;
  }

  /* ── Envoi du planning au serveur ── */
  let lastSig = null, syncing = false, subCache = null;
  async function subscription() {
    if (subCache) return subCache;
    if (!('PushManager' in window)) return null;
    const r = await reg(); if (!r || !r.pushManager) return null;
    let sub = await r.pushManager.getSubscription();
    if (!sub) {
      const key = (await (await fetch(PUSH_URL + '/vapid')).json()).key;
      sub = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: ub64(key) });
    }
    return (subCache = sub);
  }
  async function sync(jobs) {
    const now = Date.now();
    const future = ready() ? jobs.filter(j => j.due > now + 5000) : [];
    const sig = JSON.stringify(future.map(j => [j.key, Math.round(j.due / 60000)]));
    if (syncing || (sig === lastSig && (pushActive() || !ready()))) return;
    syncing = true;
    try {
      const sub = ready() ? await subscription() : null;
      if (!sub && ready()) { put(PUSH_OK, 0); return; }
      const r = await fetch(PUSH_URL + '/schedule', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device: device(), sub: sub ? sub.toJSON() : undefined, jobs: future }) });
      if (r.ok) { lastSig = sig; put(PUSH_OK, ready() ? Date.now() : 0); } else put(PUSH_OK, 0);
    } catch { put(PUSH_OK, 0); }
    finally { syncing = false; }
  }

  /* Alerte envoyée une seule fois par clé (quand le serveur ne répond pas) */
  function once(j) {
    const m = get(SENT, {}), now = Date.now();
    if (m[j.key]) return;
    m[j.key] = now;
    Object.keys(m).forEach(k => { if (now - m[k] > 3 * 86400000) delete m[k]; });
    put(SENT, m);
    show(j.title, j.body, { tag: j.tag });
  }

  let lastStatus = '';
  function check(force) {
    if (!window.RSE) return;
    const s = RSE.state(), T = RSE.totals(s), el = RSE.elapsed(s), now = Date.now();
    meta(s);
    const jobs = plan(s, T, now);
    if (perm() === 'granted') sync(jobs);
    if (!ready()) { if (lastStatus) { clear('routia-status'); lastStatus = ''; } return; }

    // Sans serveur : l'appli envoie elle-même les alertes arrivées à l'heure (dans les 10 dernières minutes)
    if (!pushActive()) jobs.filter(j => j.due <= now && j.due > now - 10 * 60000).forEach(once);
    else jobs.filter(j => j.due <= now).forEach(j => { const m = get(SENT, {}); if (!m[j.key]) { m[j.key] = now; put(SENT, m); } });

    /* Chrono affiché en notification (silencieuse, mise à jour chaque minute) */
    if (!cfg().status || !s.running) { if (lastStatus) { clear('routia-status'); lastStatus = ''; } return; }
    const M = RSE.MODES[s.mode] || {};
    let title = (M.emoji || '') + ' ' + (M.name || '') + ' depuis ' + hm(el), body;
    if (s.mode === 'drive') body = 'Pause dans ' + hm(4.5 * 3600 - T.continuous) + ' · Jour ' + hm(T.daily) + ' / ' + hm(T.dailyMax);
    else if (s.mode === 'pause') { const need = s.split15 ? 30 * 60 : 45 * 60; body = el >= need ? 'Pause validée : tu peux repartir' : 'Pause validée dans ' + hm(need - el); }
    else if (s.mode === 'rest' && RSE.restInfo) { const RI = RSE.restInfo(s); title = '😴 ' + RI.label + ' depuis ' + hm(el); body = RI.endAt > now ? 'Reprise possible à ' + hhmm(RI.endAt) + ' (encore ' + hm((RI.endAt - now) / 1000) + ')' : 'Repos fait : tu peux repartir'; }
    else body = 'Conduite du jour : ' + hm(T.daily) + ' / ' + hm(T.dailyMax);
    // v8.7 : temps de service en direct dans la notification du chrono
    if (s.mode !== 'rest' && RSE.shift) { const W = RSE.shift(s); if (W) { const mx = W.night ? 10 * 3600 : 12 * 3600; body += '\nService ' + hm(W.work) + ' / ' + hm(mx) + ' · reste ' + hm(Math.max(0, mx - W.work)); } }
    const txt = title + '|' + body;
    if (txt === lastStatus && !force) return;
    lastStatus = txt;
    show(title, body, { tag: 'routia-status', renotify: false, silent: true, vibrate: [], requireInteraction: true,
      timestamp: RSE.liveStart(s), actions: actionsFor(s.mode), data: { open: 'chrono', status: true } });
  }

  /* Demande d'autorisation (sur un appui du chauffeur) */
  async function request() {
    if (!('Notification' in window)) return 'unsupported';
    let p = Notification.permission;
    if (p === 'default') { try { p = await Notification.requestPermission(); } catch {} }
    if (p === 'granted') {
      put(CFG, Object.assign(cfg(), { on: true }));
      show('🔔 Alertes ROUTIA activées', 'Tu recevras ici les alertes du chrono : pause, fin de journée, fin de repos. Même appli fermée.', { tag: 'routia-test' });
      lastSig = null; check(true);
    }
    return p;
  }

  /* Appui sur une notification : ouvre l'onglet Chrono */
  try { navigator.serviceWorker && navigator.serviceWorker.addEventListener('message', e => {
    if (e.data && e.data.routia === 'open-chrono' && typeof window.tab === 'function') { try { window.tab('chrono'); } catch {} }
    if (e.data && e.data.routia === 'pending') applyPending().then(() => check(true));
  }); } catch {}

  setInterval(check, 20000);
  setTimeout(() => applyPending().then(() => check()), 1500);
  document.addEventListener('visibilitychange', () => applyPending().then(() => check()));
  window.addEventListener('storage', e => { if (!e.key || e.key === 'routia_rse_v1' || e.key === CFG) check(); });
  window.ROUTIA_NOTIF = { show, check, cfg, setCfg, request, perm, pushActive, _plan: plan };
})();
