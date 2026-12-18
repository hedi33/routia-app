/* ROUTIA — sauvegarde complète sur le compte : chrono détaillé, historique, infractions, paie, missions, réglages, discussions.
   Chargé par index.html après auth.js. Même fichier pour l'appli web et l'appli native. */
(() => {
  const KEYS = ['routia_rse_v1', 'routia_histo', 'routia_infractions', 'routia_paie', 'routia_paie_bulletins', 'routia_pay_cfg', 'routia_km', 'routia_mission',
    'routia_itin', 'routia_fuel', 'routia_city', 'routia_map_layers', 'routia_notif', 'routia_auto', 'routia_svc_cat'];
  const synced = k => KEYS.includes(k) || k.startsWith('routia_chat_');
  const get = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const del = k => { try { localStorage.removeItem(k); } catch {} };
  const mine = () => Object.keys(localStorage).filter(synced);
  const sum = v => (v.d || 0) + (v.w || 0) + (v.a || 0) + (v.x || 0);

  /* Réunit deux listes de périodes : même mode + même début = la même, on garde la fin la plus tardive */
  function union(a, b) {
    const m = new Map();
    (a || []).concat(b || []).forEach(x => { const k = x.mode + x.start, o = m.get(k); if (!o || x.end > o.end) m.set(k, x); });
    return [...m.values()].sort((x, y) => x.start - y.start);
  }
  const byDay = (a, b, best) => { const o = Object.assign({}, a); Object.keys(b || {}).forEach(k => { o[k] = k in o ? best(o[k], b[k]) : b[k]; }); return o; };

  function mergeChrono(l, r) {
    const out = Object.assign({}, r, l);
    const t0 = new Date().setHours(0, 0, 0, 0), all = union(union(l.sessions, l.hist), union(r.sessions, r.hist));
    out.sessions = all.filter(x => x.start >= t0).reverse();
    out.hist = all.filter(x => x.start < t0 && x.end > Date.now() - 48 * 3600000);
    ['days', 'svc', 'pauseToday'].forEach(k => { out[k] = byDay(l[k], r[k], Math.max); });
    out.mon = byDay(l.mon, r.mon, (x, y) => sum(y) > sum(x) ? y : x);
    if (l.acc || r.acc) out.acc = byDay(l.acc, r.acc, (x, y) => sum(y) > sum(x) ? y : x);
    /* appareil sans rien aujourd'hui : reprend aussi la conduite continue */
    if (!(l.sessions || []).length && !l.running && r.sessionDay === l.sessionDay) { out.continuous = r.continuous; out.split15 = r.split15; }
    return out;
  }

  function merge(k, l, r) {
    if (r == null) return l;
    if (l == null) return r;
    if (k === 'routia_rse_v1') return mergeChrono(l, r);
    if (k === 'routia_histo') return union(l, r);
    if (k === 'routia_infractions') {
      const m = new Map(l.map(x => [x.key, x]));
      r.forEach(x => { if (!m.has(x.key) || x.value > m.get(x.key).value) m.set(x.key, x); });
      return [...m.values()];
    }
    if (k.startsWith('routia_chat_')) return r.length >= l.length ? r : l;
    if (Array.isArray(l) && Array.isArray(r)) {
      const m = new Map(); l.concat(r).forEach(x => m.set(x && x.id != null ? x.id : JSON.stringify(x), x)); return [...m.values()];
    }
    return r;
  }

  /* Ce qu'on envoie. Le chrono en cours part comme une période arrêtée maintenant (il ne tournera pas sur l'autre appareil). */
  function collect() {
    const data = {};
    mine().sort().forEach(k => { const v = get(k); if (v != null) data[k] = v; });
    const c = data.routia_rse_v1;
    if (c && c.running && c.startedAt) {
      const start = c.startedAt - (c.accum || 0) * 1000, minute = Math.floor(Date.now() / 60000) * 60000;
      data.routia_rse_v1 = Object.assign({}, c, { running: false, startedAt: null, accum: 0,
        sessions: (c.sessions || []).concat(minute > start ? [{ mode: c.mode, start, end: minute }] : []) });
      /* les totaux du jour comptent aussi ce qui tourne */
      const d = new Date(), today = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      const sec = Math.max(0, Math.round((minute - Math.max(start, new Date().setHours(0, 0, 0, 0))) / 1000)), out = data.routia_rse_v1;
      const add = o => Object.assign({}, o, { [today]: ((o || {})[today] || 0) + sec });
      if (c.mode === 'drive') { out.days = add(out.days); out.continuous = (c.continuous || 0) + Math.round((minute - start) / 1000); }
      if (['drive', 'work', 'dispo'].includes(c.mode)) out.svc = add(out.svc);
    }
    return data;
  }

  const base = () => ((window.ROUTIA_CONFIG && window.ROUTIA_CONFIG.AI_PROXY_URL) || '').replace(/\/$/, '');
  async function call(method, body) {
    const token = get('routia_token');
    const r = await fetch(base() + '/data', { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
    return { status: r.status, data: await r.json() };
  }

  let busy = null;
  /* Renvoie true si des données du compte ont été ajoutées sur ce téléphone */
  function sync() {
    if (busy) return busy;
    busy = (async () => {
      const email = (get('routia_user') || {}).email;
      if (!email || !get('routia_token') || !navigator.onLine) return false;
      /* Autre compte sur ce téléphone : ses données ne passent pas sur celui-ci */
      const owner = get('routia_data_owner');
      if (owner && owner !== email) {
        /* mises de côté sur ce téléphone (rien n'est perdu), puis reprise de celles du compte qui revient */
        const keep = {}; mine().forEach(k => { keep[k] = localStorage.getItem(k); });
        put('routia_stash_' + owner, keep); mine().forEach(del); del('routia_data_rev'); del('routia_data_sent');
        const back = get('routia_stash_' + email) || {};
        Object.keys(back).forEach(k => { try { localStorage.setItem(k, back[k]); } catch {} });
        del('routia_stash_' + email);
      }
      put('routia_data_owner', email);
      const srv = await call('GET');
      if (srv.status !== 200) return false;
      let changed = false;
      if (srv.data.rev !== (get('routia_data_rev') || 0)) {
        /* un autre appareil a écrit depuis notre dernier passage : on réunit */
        Object.keys(srv.data.data || {}).filter(synced).forEach(k => {
          const before = localStorage.getItem(k), v = merge(k, get(k), srv.data.data[k]);
          if (JSON.stringify(v) !== before) { put(k, v); changed = true; }
        });
        put('routia_data_rev', srv.data.rev); del('routia_data_sent');
      }
      const data = collect(), txt = JSON.stringify(data);
      if (Object.keys(data).length && txt !== localStorage.getItem('routia_data_sent')) {
        const res = await call('PUT', { rev: srv.data.rev, data });
        if (res.status === 200) { put('routia_data_rev', res.data.rev); try { localStorage.setItem('routia_data_sent', txt); } catch {} }
      }
      return changed;
    })().catch(() => false).finally(() => { busy = null; });
    return busy;
  }

  window.ROUTIA_DATA = { sync, merge, collect };

  const A = window.ROUTIA_AUTH;
  if (!A) return;
  const syncNow = A.syncNow, logout = A.logout;
  /* à l'ouverture et à la connexion : on recharge une fois si le compte a apporté des données */
  A.syncNow = async force => { await syncNow(force); if (await sync() && force) location.reload(); };
  A.logout = async () => { await sync(); return logout(); };
  document.addEventListener('visibilitychange', () => { sync(); });
  setInterval(sync, 5 * 60000);
})();
