/* ROUTIA natif : recopie ce que lit le service du tachygraphe dans le chrono.
   Chargé par index.html. Sans effet hors de l'application Android. */
(() => {
  if (!window.Capacitor || !Capacitor.isNativePlatform()) return;
  const Tachy = Capacitor.Plugins.Tachy;
  const get = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const STALE = 180000;
  let busy = false;

  /* Repos de moins de 3 h = pause */
  const apply = (mode, at) => {
    const s = RSE.state();
    if (mode === 'rest' && Date.now() - at < 3 * 3600000) mode = 'pause';
    if (!(s.running && s.mode === mode)) RSE.switchAt(mode, at, 'tachy');
  };

  /* Journal des infractions repérées : celles du tachy (compteurs) + celles calculées sur les activités */
  function journal(fromTacho) {
    const list = get('routia_infractions') || [];
    const add = (key, type, at, value) => {
      const old = list.find(x => x.key === key);
      if (old) old.value = Math.max(old.value, value); else list.push({ key, type, at, value });
    };
    fromTacho.forEach(x => add(x.key, x.type, x.at, x.value));
    const s = RSE.state(), W = RSE.shift(s), T = RSE.totals(s), now = Date.now();
    const day = new Date().toLocaleDateString('fr-CA');
    if (W) {
      const k = Math.round(W.start / 600000), max = W.night ? 600 : 720;
      if (W.run > 6 * 3600) add('run' + k, 'run', now, Math.round(W.run / 60));
      if (W.work > max * 60) add('svc' + k, 'svc', now, Math.round(W.work / 60));
      if (W.work > 9 * 3600 && W.pauseTot < 45 * 60) add('pause' + k, 'pause', now, Math.round(W.pauseTot / 60));
      if (s.running && s.mode !== 'rest' && s.mode !== 'pause' && now - W.start > 15 * 3600000) add('amp' + k, 'amp', now, Math.round((now - W.start) / 60000));
    }
    if (T.extLeft === 0 && T.daily > 9 * 3600) add('ext' + day, 'ext', now, Math.round(T.daily / 60));
    const limit = now - 56 * 86400000;
    put('routia_infractions', list.filter(x => x.at > limit));
  }

  async function tick() {
    if (busy || !window.RSE) return;
    busy = true;
    try {
      const st = await Tachy.state(), r = st.reading || {};
      let done = get('routia_natif_done') || 0;
      (st.changes || []).forEach(c => {
        if (c.at <= done) return;
        if (c.mode === 'stop') RSE.stopAt(c.at); else apply(c.mode, c.at);
        done = c.at;
      });
      put('routia_natif_done', done);
      put('routia_natif_etat', { running: st.running, linked: st.linked, name: st.name, status: st.status });
      const s0 = RSE.state(), svc = s0.svc || {}, mon = new Date(); mon.setHours(0, 0, 0, 0); mon.setDate(mon.getDate() - (mon.getDay() + 6) % 7);
      let before = 0;
      const t0 = new Date().setHours(0, 0, 0, 0);
      for (const d = new Date(mon); d.getTime() < t0; d.setDate(d.getDate() + 1)) before += svc[d.getFullYear() + '-' + RSE.pad(d.getMonth() + 1) + '-' + RSE.pad(d.getDate())] || 0;
      await Tachy.context({ svcBefore: before, svcMax: RSE.svcMax() });
      journal(st.infractions || []);
      const fresh = r.at && Date.now() - r.at < 120000;
      if (fresh) {
        const sec = v => v == null ? null : v * 60;
        const d = Object.assign({}, r, st.extra, { dayMax: r.day > 540 ? 600 : 540, fromTacho: true });
        put('routia_tachy_view', { at: r.at, d });
        put('routia_tachy_totals', { at: r.at, continuous: sec(r.continuous), day: sec(r.day), week: sec(r.week), fortnight: sec(r.fortnight) });
        put('routia_tachy_live', r.at);
        const s = RSE.state();
        if (s.running && s.mode === 'pause' && r.activity === 'rest' && r.since >= 180 && s.src === 'tachy') RSE.convertCurrent('rest');
      } else {
        /* Plus de nouvelles du camion : le chrono piloté par le tachy ne continue pas tout seul */
        const s = RSE.state();
        if (r.at && s.running && s.src === 'tachy' && Date.now() - r.at > STALE) RSE.stopAt(r.at);
      }
    } catch (e) { console.warn('tachy natif', e); }
    finally { busy = false; }
  }

  /* Le chrono GPS ne tourne que pour ceux qui ont choisi le chrono manuel */
  const gps = () => {
    let manual = false; try { manual = localStorage.getItem('routia_manuel') === '1'; } catch {}
    const c = get('routia_auto') || {};
    if (!manual && c.on !== false) { put('routia_auto', Object.assign(c, { on: false })); if (window.ROUTIA_AUTO) ROUTIA_AUTO.apply(); }
  };

  (async () => {
    gps();
    try { const st = await Tachy.state(); if (st.address && !st.running) await Tachy.start({}); } catch {}
    tick();
  })();
  setInterval(tick, 3000);
  setInterval(gps, 10000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  Capacitor.Plugins.App?.addListener('backButton', ({ canGoBack }) => canGoBack ? history.back() : Capacitor.Plugins.App.minimizeApp());
  window.ROUTIA_NATIF = { Tachy, tick };
})();
