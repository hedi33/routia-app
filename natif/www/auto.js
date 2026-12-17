/* ═══════════════════════════════════════════════════════
   ROUTIA — Chrono automatique (GPS)
   Chargé par index.html, au-dessus de toutes les pages.
   - Le camion roule (≥ 10 km/h pendant 15 s)  → Conduite
   - Le camion est arrêté (< 5 km/h pendant 2 min) → Pause (heure de l'arrêt)
   - Arrêt ≥ 15 min → carte « on le garde en pause ? »
   - GPS coupé plus de 5 min → carte « tu faisais quoi ? »
   Les réglages sont faits dans chrono.html (clé routia_auto).
   Aide au suivi : le chronotachygraphe fait foi.
═══════════════════════════════════════════════════════ */
(() => {
  if (!window.RSE) return;
  const CFG_KEY = 'routia_auto', ST_KEY = 'routia_auto_status', LAST_KEY = 'routia_auto_last';
  const START_KMH = 10, STILL_KMH = 5, START_SEC = 15, ASK_PAUSE_MIN = 15, GAP_MIN = 5, GAP_MAX_H = 6, MAX_ACC = 50;

  const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const cfg = () => Object.assign({ on:true, awake:true, stopDelay:120 }, read(CFG_KEY, {}));
  const status = gps => write(ST_KEY, { gps, at: Date.now() });
  const hhmm = t => { const d = new Date(t); return RSE.pad(d.getHours()) + 'h' + RSE.pad(d.getMinutes()); };

  let watchId = null, prev = null, moveSince = null, stillSince = null, wake = null, askedStop = null, asking = false;

  function dist(a, b) {
    const R = 6371000, r = Math.PI / 180;
    const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
    const h = Math.sin(dLat/2) ** 2 + Math.cos(a.lat*r) * Math.cos(b.lat*r) * Math.sin(dLon/2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  const driving = () => { const s = RSE.state(); return s.running && s.mode === 'drive'; };
  /* v7.9 : tachygraphe connecté (lu il y a moins de 2 min) → c'est lui qui pilote le chrono, pas le GPS */
  const tachyLive = () => Date.now() - read('routia_tachy_live', 0) < 120000;

  /* ── Réception d'une position ── */
  function onPos(p) {
    const c = p.coords, t = p.timestamp || Date.now();
    if (tachyLive()) { status('ok'); prev = null; moveSince = stillSince = null; return; }
    if (c.accuracy > MAX_ACC) { status('weak'); return; }
    status('ok');
    checkGap(t);
    write(LAST_KEY, t);
    const here = { lat: c.latitude, lon: c.longitude, t };
    let kmh = (c.speed != null && !isNaN(c.speed)) ? c.speed * 3.6 : null;
    if (kmh == null && prev && t - prev.t >= 2000) kmh = dist(prev, here) / ((t - prev.t) / 1000) * 3.6;
    prev = here;
    if (kmh == null) return;
    handleSpeed(kmh, t);
  }

  function handleSpeed(kmh, t) {
    if (kmh >= START_KMH) {
      stillSince = null;
      if (moveSince == null) moveSince = t;
      if (t - moveSince >= START_SEC * 1000 && !driving()) {
        RSE.switchAt('drive', moveSince, 'auto');
        hideCard('stop');
      }
    } else if (kmh < STILL_KMH) {
      moveSince = null;
      if (stillSince == null) stillSince = t;
      checkStop(t);
    } else {
      stillSince = null;           // roulage au pas (bouchon) : on reste en conduite
    }
  }

  /* Arrêt confirmé après le délai réglé (2 min par défaut) */
  function checkStop(now) {
    if (stillSince == null || !driving()) return;
    if (now - stillSince >= cfg().stopDelay * 1000) {
      RSE.switchAt('pause', stillSince, 'auto');
      askedStop = null;
    }
  }

  function onErr(e) { status(e && e.code === 1 ? 'denied' : 'off'); }

  /* Toutes les 5 s : arrêt sans nouvelle position, carte de pause */
  setInterval(() => {
    if (!cfg().on || tachyLive()) return;
    const now = Date.now();
    checkStop(now);
    // À l'arrêt, le téléphone envoie peu de positions : on en redemande une toutes les 30 s
    if (!asking && document.visibilityState === 'visible' && now - (read(LAST_KEY, 0)) > 30000 && 'geolocation' in navigator) {
      asking = true;
      navigator.geolocation.getCurrentPosition(p => { asking = false; onPos(p); }, e => { asking = false; onErr(e); },
        { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
    }
    const st = read(ST_KEY, null);
    if (st && st.gps === 'ok' && now - (read(LAST_KEY, now)) > 90000) status('off');
    const s = RSE.state();
    if (s.running && s.mode === 'pause' && s.src === 'auto') {
      const start = RSE.liveStart(s);
      if (now - start >= ASK_PAUSE_MIN * 60000 && askedStop !== start) {
        askedStop = start;
        showCard('stop', `Arrêt détecté depuis ${hhmm(start)}`, 'Il est compté en pause. C\'est bien ça ?', [
          ['Oui, pause', () => {}],
          ['Travail', () => RSE.convertCurrent('work')],
          ['Dispo', () => RSE.convertCurrent('dispo')],
          ['Repos', () => RSE.convertCurrent('rest')],
        ]);
      }
    }
  }, 5000);

  /* ── GPS coupé (appli fermée, écran éteint, autre appli devant) ── */
  function checkGap(t) {
    const last = read(LAST_KEY, null);
    if (!last) return;
    const gap = t - last;
    if (gap < GAP_MIN * 60000 || gap > GAP_MAX_H * 3600000) return;
    if (!RSE.state().running) return;
    showCard('gap', `Pas de GPS entre ${hhmm(last)} et ${hhmm(t)}`, 'Tu faisais quoi pendant ce temps ?', [
      ['Conduite', () => RSE.addPeriod('drive', last, t, { src:'trou-gps' })],
      ['Travail',  () => RSE.addPeriod('work', last, t, { src:'trou-gps' })],
      ['Pause',    () => RSE.addPeriod('pause', last, t, { src:'trou-gps' })],
      ['Dispo',    () => RSE.addPeriod('dispo', last, t, { src:'trou-gps' })],
      ['Plus tard', () => {}],
    ]);
  }

  /* ── Cartes en bas de l'écran ── */
  function css() {
    if (document.getElementById('auto-css')) return;
    const st = document.createElement('style'); st.id = 'auto-css';
    st.textContent = `.auto-card{position:fixed;left:10px;right:10px;bottom:calc(74px + env(safe-area-inset-bottom,0px));z-index:45;
      background:#0C1220;border:1px solid #FFAA0066;border-radius:16px;padding:14px;box-shadow:0 10px 30px #000C;animation:fade .2s ease}
      .auto-card b{display:block;color:#FFAA00;font-size:14px;margin-bottom:3px}
      .auto-card p{color:#8A9BBE;font-size:12px;margin-bottom:10px}
      .auto-card .row{display:flex;gap:6px;flex-wrap:wrap}
      .auto-card button{flex:1;min-width:70px;background:#111928;border:1px solid #1A2840;color:#E4EBF8;border-radius:10px;padding:10px 6px;font-size:12px;font-weight:700}
      .auto-card button:first-child{background:#FFAA00;color:#040608;border-color:#FFAA00}`;
    document.head.appendChild(st);
  }
  function hideCard(kind) { const c = document.getElementById('auto-card'); if (c && (!kind || c.dataset.kind === kind)) c.remove(); }
  function showCard(kind, title, text, actions) {
    css(); hideCard();
    const c = document.createElement('div');
    c.className = 'auto-card'; c.id = 'auto-card'; c.dataset.kind = kind;
    c.innerHTML = '<b></b><p></p><div class="row"></div>';
    c.querySelector('b').textContent = title;
    c.querySelector('p').textContent = text;
    actions.forEach(([lbl, fn]) => {
      const b = document.createElement('button'); b.textContent = lbl;
      b.onclick = () => { fn(); hideCard(); };
      c.querySelector('.row').appendChild(b);
    });
    document.body.appendChild(c);
    try { navigator.vibrate && navigator.vibrate(200); } catch {}
    try { if (document.hidden && window.ROUTIA_NOTIF) ROUTIA_NOTIF.show(title, text + ' Ouvre ROUTIA pour répondre.', { tag: 'routia-auto' }); } catch {}
  }

  /* ── Écran allumé pendant la conduite ── */
  async function keepAwake(want) {
    try {
      if (want && !wake && 'wakeLock' in navigator && document.visibilityState === 'visible') {
        wake = await navigator.wakeLock.request('screen');
        wake.addEventListener('release', () => { wake = null; });
      } else if (!want && wake) { await wake.release(); wake = null; }
    } catch { wake = null; }
  }

  /* ── Démarrage / arrêt selon les réglages ── */
  function apply() {
    const c = cfg();
    if (c.on && watchId == null && 'geolocation' in navigator) {
      watchId = navigator.geolocation.watchPosition(onPos, onErr, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
    } else if (!c.on && watchId != null) {
      navigator.geolocation.clearWatch(watchId); watchId = null;
      moveSince = stillSince = prev = null; hideCard();
      try { localStorage.removeItem(LAST_KEY); } catch {}
    }
    keepAwake(c.on && c.awake);
  }

  window.addEventListener('storage', e => { if (e.key === CFG_KEY || e.key === null) apply(); });
  document.addEventListener('visibilitychange', () => apply());
  window.ROUTIA_AUTO = { apply, _speed: handleSpeed, _gap: checkGap };
  apply();
})();
