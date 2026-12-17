/* ═══════════════════════════════════════════════════════
   ROUTIA — Comptes en ligne (v10)
   Le mot de passe est transformé dans le téléphone (PBKDF2) avant l'envoi : le serveur ne le reçoit jamais en clair.
   Sauvegarde en ligne : profil + historique du mois du chrono (s.mon). Le reste reste sur le téléphone.
═══════════════════════════════════════════════════════ */
(function () {
  const API = () => ((window.ROUTIA_CONFIG && window.ROUTIA_CONFIG.AI_PROXY_URL) || '').replace(/\/$/, '');
  const st = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
    del(k) { try { localStorage.removeItem(k); } catch {} },
  };
  const RSE_KEY = 'routia_rse_v1', INBOX = 'routia_mon_inbox';
  const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  const tot = v => (v.d || 0) + (v.w || 0) + (v.a || 0) + (v.x || 0);

  async function key(pw, email) {
    const enc = new TextEncoder();
    const base = await crypto.subtle.importKey('raw', enc.encode(String(pw).normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
    return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('routia:' + email), iterations: 150000 }, base, 256));
  }

  async function call(method, path, body, auth) {
    const base = API();
    if (!base) return { ok: false, status: 0, data: { error: 'Serveur non configuré' } };
    const headers = { 'Content-Type': 'application/json' };
    if (auth) { const t = st.get('routia_token'); if (!t) return { ok: false, status: 401, data: { error: 'Non connecté' } }; headers.Authorization = 'Bearer ' + t; }
    try {
      const r = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
      let data = {}; try { data = await r.json(); } catch {}
      if (r.status === 401 && auth) st.del('routia_token');
      return { ok: r.ok, status: r.status, data };
    } catch {
      return { ok: false, status: 0, data: { error: 'Pas de connexion. Vérifie ton réseau et réessaie.' } };
    }
  }

  /* Historique du chrono : lecture / fusion (le jour le plus rempli gagne) */
  function localMon() { const s = st.get(RSE_KEY); return (s && s.mon) || {}; }
  function mergeLocal(mon) {
    if (!mon || typeof mon !== 'object') return;
    const s = st.get(RSE_KEY);
    if (s && s.days) {
      s.mon = s.mon || {}; s.svc = s.svc || {}; s.acc = s.acc || {};
      /* les totaux du compte servent aussi au bilan (jour, semaine, quinzaine) des 3 dernières semaines */
      const lim = new Date(Date.now() - 21 * 86400000).toISOString().slice(0, 10);
      Object.keys(mon).forEach(k => {
        if (!s.mon[k] || tot(mon[k]) > tot(s.mon[k])) s.mon[k] = mon[k];
        if (k < lim) return;
        s.acc[k] = mon[k];
        s.days[k] = Math.max(s.days[k] || 0, mon[k].d || 0);
        s.svc[k] = Math.max(s.svc[k] || 0, tot(mon[k]));
      });
      st.set(RSE_KEY, s);
    } else {
      /* Téléphone neuf : rse.js reprendra ces jours au prochain démarrage */
      const ib = st.get(INBOX) || {};
      Object.keys(mon).forEach(k => { if (!ib[k] || tot(mon[k]) > tot(ib[k])) ib[k] = mon[k]; });
      st.set(INBOX, ib);
    }
  }

  function accept(res, email) {
    st.set('routia_token', res.data.token);
    const u = Object.assign({}, res.data.user, { srv: true });
    st.set('routia_user', u);
    const acc = st.get('routia_accounts') || {}; acc[email] = u; st.set('routia_accounts', acc);
    if (res.data.sync && res.data.sync.mon) mergeLocal(res.data.sync.mon);
    return u;
  }

  async function signup(p) {
    const email = p.email.trim().toLowerCase();
    const res = await call('POST', '/auth/signup', { email, name: p.name, spec: p.spec, region: p.region, pw: await key(p.password, email), sync: { mon: localMon() } });
    return res.ok ? { ok: true, user: accept(res, email) } : { ok: false, status: res.status, error: res.data.error || 'Erreur' };
  }
  async function forgot(emailRaw) {
    const res = await call('POST', '/auth/forgot', { email: emailRaw.trim().toLowerCase() });
    return res.ok ? { ok: true } : { ok: false, status: res.status, error: res.data.error || 'Erreur' };
  }
  async function reset(emailRaw, code, password) {
    const email = emailRaw.trim().toLowerCase();
    const res = await call('POST', '/auth/reset', { email, code, newpw: await key(password, email) });
    return res.ok ? { ok: true } : { ok: false, status: res.status, error: res.data.error || 'Erreur' };
  }
  async function login(emailRaw, password) {
    const email = emailRaw.trim().toLowerCase();
    const res = await call('POST', '/auth/login', { email, pw: await key(password, email) });
    return res.ok ? { ok: true, user: accept(res, email) } : { ok: false, status: res.status, error: res.data.error || 'Erreur' };
  }
  async function logout() { await call('POST', '/auth/logout', null, true); st.del('routia_token'); }
  async function changePassword(oldPw, newPw) {
    const u = st.get('routia_user') || {};
    const res = await call('POST', '/auth/password', { pw: await key(oldPw, u.email), newpw: await key(newPw, u.email) }, true);
    return res.ok ? { ok: true } : { ok: false, error: res.data.error || 'Erreur' };
  }
  async function deleteAccount(pw) {
    const u = st.get('routia_user') || {};
    const res = await call('POST', '/auth/delete', { pw: await key(pw, u.email) }, true);
    if (res.ok) { st.del('routia_token'); }
    return res.ok ? { ok: true } : { ok: false, error: res.data.error || 'Erreur' };
  }
  async function saveProfile(u) { if (!st.get('routia_token')) return; await call('PUT', '/me', { name: u.name, spec: u.spec, region: u.region }, true); }

  let lastSync = 0, busy = false;
  async function syncNow(force) {
    if (busy || !st.get('routia_token') || !navigator.onLine) return;
    if (!force && Date.now() - lastSync < 10 * 60000) return;
    busy = true; lastSync = Date.now();
    try {
      const res = await call('PUT', '/sync', { mon: localMon() }, true);
      if (res.ok && res.data.sync) mergeLocal(res.data.sync.mon);
    } finally { busy = false; }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') syncNow(); });
  setInterval(() => syncNow(), 30 * 60000);

  window.ROUTIA_AUTH = { forgot, reset, signup, login, logout, changePassword, deleteAccount, saveProfile, syncNow, hasToken: () => !!st.get('routia_token') };
})();
