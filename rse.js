/* ═══════════════════════════════════════════════════════
   ROUTIA — Moteur Chrono RSE partagé (CE 561/2006)
   Utilisé par chrono.html (page complète), chrono-mini.html (bloc accueil)
   et auto.js (chrono automatique GPS).
   Le temps est calculé à partir de l'horloge : il reste juste même si
   le téléphone met l'app en veille.

   v6.5 : chaque période du jour garde son heure de début et de fin.
   On peut ajouter, modifier ou supprimer une période après coup :
   les totaux du jour (conduite, conduite continue, pauses) sont recalculés.

   v6.6 : mode Travail (autres tâches : chargement, déchargement, attente à quai…).
   Le travail ne compte pas comme une pause : la conduite continue n'est pas remise à zéro.

   v6.7 : un repos (ou une pause, une dispo) commencé avant minuit n'est plus remis à zéro à minuit.
   Type de repos (11h, 9h, 24h, 45h) et heure de reprise possible.

   v7.1 : journée de travail suivie même après minuit (historique de 48h) :
   amplitude, temps de travail (conduite + travail), pauses et travail de nuit (0h-5h).

   v8.6 : temps de service de chaque jour gardé 3 semaines (s.svc) pour la limite hebdomadaire
   (Code des transports, R3312-50 : 56h longue distance, 52h courte distance, 48h messagerie).

   v8.8 : archive du mois (s.mon) : conduite, travail et dispo de chaque jour, gardée 13 mois,
   pour comparer avec la fiche de paie (demande de Tio Max).
═══════════════════════════════════════════════════════ */
window.RSE = (() => {
  const KEY = 'routia_rse_v1';
  const SESSION_FLAG = 'routia_rse_session';
  const MAX_SESSIONS = 300;

  const MODES = {
    drive: { label:'CONDUITE EN COURS', limitLbl:'Limite continue : 4h30', maxSec:4.5*3600, color:'#FFAA00', glowColor:'#FFAA0015', emoji:'🚛', name:'Conduite',      btnBg:'#FFAA00', btnShadow:'#FFAA0050', btnColor:'#000' },
    work:  { label:'TRAVAIL EN COURS',  limitLbl:'Travail sans pause : 6h max', maxSec:6*3600, color:'#FF6B35', glowColor:'#FF6B3510', emoji:'⚒️', name:'Travail',        btnBg:'#FF6B35', btnShadow:'#FF6B3540', btnColor:'#000' },
    pause: { label:'PAUSE EN COURS',    limitLbl:'Durée minimale pause : 45 min', maxSec:45*60, color:'#00DFFF', glowColor:'#00DFFF10', emoji:'☕', name:'Pause', btnBg:'#00DFFF', btnShadow:'#00DFFF40', btnColor:'#000' },
    rest:  { label:'REPOS JOURNALIER',  limitLbl:'Repos minimum : 11h', maxSec:11*3600, color:'#00E87A', glowColor:'#00E87A10', emoji:'😴', name:'Repos',          btnBg:'#00E87A', btnShadow:'#00E87A40', btnColor:'#000' },
    dispo: { label:'DISPONIBILITÉ',     limitLbl:'Temps de disponibilité', maxSec:3*3600, color:'#AA55FF', glowColor:'#AA55FF10', emoji:'⏳', name:'Disponibilité', btnBg:'#AA55FF', btnShadow:'#AA55FF40', btnColor:'#fff' },
  };

  const pad = n => String(n).padStart(2, '0');
  const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
  const today = () => dayKey(new Date());
  /* v10.30 : heures de nuit (22h → 7h, heure locale) : millisecondes de [a, b[ qui tombent dans la nuit */
  function nightMs(a, b) {
    if (!(b > a)) return 0;
    let t = 0;
    const d = new Date(a); d.setHours(0, 0, 0, 0);
    for (; d.getTime() < b; d.setDate(d.getDate() + 1)) {
      const m0 = d.getTime(), e = new Date(d), n = new Date(d), nx = new Date(d);
      e.setHours(7, 0, 0, 0); n.setHours(22, 0, 0, 0); nx.setDate(nx.getDate() + 1);
      t += Math.max(0, Math.min(b, e.getTime()) - Math.max(a, m0));
      t += Math.max(0, Math.min(b, nx.getTime()) - Math.max(a, n.getTime()));
    }
    return t;
  }

  const midnight = () => { const d = new Date(); d.setHours(0,0,0,0); return d.getTime(); };
  const REST_TYPES = {
    '11': { h:11, label:'Repos journalier',         short:'journalier' },
    '9':  { h:9,  label:'Repos journalier réduit',  short:'jour. réduit' },
    '24': { h:24, label:'Repos hebdo réduit',       short:'hebdo réduit' },
    '45': { h:45, label:'Repos hebdomadaire',       short:'hebdo' },
  };
  let idSeq = 0;
  const newId = () => 'p' + Date.now().toString(36) + (idSeq++).toString(36);

  function blank() {
    return { mode:'drive', running:false, startedAt:null, accum:0,
             continuous:0, split15:false, pauseToday:{}, sessions:[], days:{}, sessionDay: today(),
             base:{ day: today(), cont:0, split:false } };
  }

  /* Complète une période : id, heure de début, couleurs */
  function norm(x) {
    if (!x.id) x.id = newId();
    if (!x.start) x.start = x.end - x.dur * 1000;
    const M = MODES[x.mode] || MODES.drive;
    x.color = M.color; x.emoji = M.emoji; x.name = M.name;
    x.dur = Math.max(0, Math.round((x.end - x.start) / 1000));
    return x;
  }

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (s && s.days) { s.sessions = (s.sessions || []).map(norm); return s; }
    } catch {}
    return blank();
  }
  function save(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} }

  /* Début réel du segment en cours (ms) */
  const liveStart = s => (s.startedAt || Date.now()) - (s.accum || 0) * 1000;
  /* Durée du segment en cours (secondes) */
  const live = s => Math.floor(s.accum + (s.running && s.startedAt ? (Date.now() - s.startedAt) / 1000 : 0));

  function pushSession(s, mode, start, end, extra) {
    if (end - start < 1000) return;
    s.sessions.push(norm(Object.assign({ mode, start, end }, extra || {})));
  }
  function sortSessions(s) {
    s.sessions.sort((a, b) => b.start - a.start);
    s.sessions = s.sessions.slice(0, MAX_SESSIONS);
  }

  /* Recalcule les totaux du jour à partir des périodes du jour */
  function rebuild(s) {
    const t0 = midnight();
    const list = s.sessions.filter(x => x.end > t0).sort((a, b) => a.start - b.start);
    let drive = 0, pauses = 0;
    let cont = s.base && s.base.day === today() ? s.base.cont : 0;
    let split = s.base && s.base.day === today() ? s.base.split : false;
    list.forEach(x => {
      const d = Math.round((x.end - Math.max(x.start, t0)) / 1000);
      if (x.mode === 'drive') { drive += d; cont += d; }
      if (x.mode === 'pause' || x.mode === 'rest') {
        pauses += d;
        // Règle de la pause : 45 min d'un coup, ou 15 min puis 30 min, ou repos → conduite continue remise à zéro
        if (x.mode === 'rest' || d >= 45*60 || (split && d >= 30*60)) { cont = 0; split = false; }
        else if (d >= 15*60) split = true;
      }
    });
    s.days[today()] = drive;
    // v8.6 : temps de service du jour (conduite + travail + dispo)
    s.svc = s.svc || {};
    s.svc[today()] = list.filter(x => x.mode === 'drive' || x.mode === 'work' || x.mode === 'dispo')
      .reduce((t, x) => t + Math.round((x.end - Math.max(x.start, t0)) / 1000), 0);
    s.pauseToday[today()] = pauses;
    // v8.8 : archive du mois — aujourd'hui (et hier s'il a des périodes) recalculés à partir des périodes gardées
    s.mon = s.mon || {};
    const all = (s.hist || []).concat(s.sessions);
    const y0 = new Date(t0); y0.setDate(y0.getDate() - 1);
    [[y0.getTime(), t0, false], [t0, Infinity, true]].forEach(([a, b, always]) => {
      const r = { d:0, w:0, a:0, n:0 }; let hit = false;
      all.forEach(x => {
        const o = Math.min(x.end, b) - Math.max(x.start, a);
        if (o <= 0) return;
        hit = true;
        if (x.mode === 'drive') r.d += o; else if (x.mode === 'work') r.w += o; else if (x.mode === 'dispo') r.a += o;
        if (x.mode === 'drive' || x.mode === 'work' || x.mode === 'dispo') r.n += nightMs(Math.max(x.start, a), Math.min(x.end, b));
      });
      if (!hit && !always) return;
      const k = dayKey(new Date(a)), old = s.mon[k] || {};
      s.mon[k] = { d: Math.round(r.d / 1000), w: Math.round(r.w / 1000), a: Math.round(r.a / 1000), nt: Math.round(r.n / 1000) };
      if (old.x) s.mon[k].x = old.x;
    });
    s.continuous = cont;
    s.split15 = split;
    /* journées venues du compte (faites sur un autre appareil ou l'appli web) : le plus rempli gagne */
    const sum = v => (v.d || 0) + (v.w || 0) + (v.a || 0) + (v.x || 0);
    const lim = dayKey(new Date(Date.now() - 21 * 86400000));
    Object.keys(s.acc || {}).forEach(k => {
      const v = s.acc[k];
      if (k < lim) return delete s.acc[k];
      if (!s.mon[k] || sum(v) > sum(s.mon[k])) s.mon[k] = v;
      s.days[k] = Math.max(s.days[k] || 0, v.d || 0);
      s.svc[k] = Math.max(s.svc[k] || 0, sum(v));
    });
  }

  /* Nouvelle session (app rouverte) : le segment en cours est remis à zéro.
     Un chrono qui tourne encore n'est jamais effacé. Nouveau jour : périodes du jour vidées. */
  function init() {
    const s = load();
    let fresh = false;
    try { fresh = !sessionStorage.getItem(SESSION_FLAG); sessionStorage.setItem(SESSION_FLAG, '1'); } catch {}
    if (fresh && !s.running) { s.accum = 0; s.startedAt = null; s.mode = 'drive'; }
    if (s.sessionDay !== today()) {
      const t0 = midnight();
      // v6.7 : repos, pause ou dispo commencés avant minuit : on garde leur vraie heure de début (plus de remise à zéro)
      const keepWhole = s.running && s.startedAt && (s.mode === 'rest' || s.mode === 'pause' || s.mode === 'dispo');
      const cut = s.running && s.startedAt && !keepWhole && liveStart(s) < t0;
      // Conduite qui continue après minuit : la partie d'avant minuit compte pour la veille et pour la conduite continue
      const before = cut ? Math.max(0, Math.round((t0 - liveStart(s)) / 1000)) : 0;
      if (cut && s.mode === 'drive') { const y = dayKey(new Date(t0 - 3600000)); s.days[y] = (s.days[y] || 0) + before; }
      if (cut && (s.mode === 'drive' || s.mode === 'work')) { const y = dayKey(new Date(t0 - 3600000)); s.svc = s.svc || {}; s.svc[y] = (s.svc[y] || 0) + before; }
      const carry = s.running && s.mode === 'drive';
      s.base = { day: today(), cont: carry ? s.continuous + before : 0, split: carry ? s.split15 : false };
      // v7.1 : les périodes d'hier sont gardées 48h pour suivre la journée de travail après minuit
      s.hist = (s.hist || []).concat(s.sessions.map(x => ({ mode: x.mode, start: x.start, end: x.end })));
      if (cut) s.hist.push({ mode: s.mode, start: liveStart(s), end: t0 });
      s.hist = s.hist.filter(x => x.end > Date.now() - 48 * 3600000);
      s.sessions = []; s.sessionDay = today(); s.pauseToday = {};
      if (cut) { s.startedAt = t0; s.accum = 0; }
    }
    // garde 3 semaines d'historique
    const limit = dayKey(new Date(Date.now() - 21 * 86400000));
    Object.keys(s.days).forEach(k => { if (k < limit) delete s.days[k]; });
    // v8.6 : premier lancement : on reprend le temps de service des 48 dernières heures
    if (!s.svc) {
      s.svc = {};
      (s.hist || []).forEach(x => { if (x.mode === 'drive' || x.mode === 'work' || x.mode === 'dispo') { const k = dayKey(new Date(x.start)); s.svc[k] = (s.svc[k] || 0) + Math.round((x.end - x.start) / 1000); } });
    }
    Object.keys(s.svc).forEach(k => { if (k < limit) delete s.svc[k]; });
    // v8.8 : premier lancement : on reprend les 3 dernières semaines (conduite connue, travail + dispo non détaillés)
    if (!s.monV) {
      s.mon = s.mon || {};
      new Set(Object.keys(s.days || {}).concat(Object.keys(s.svc || {}))).forEach(k => {
        if (s.mon[k]) return;
        const d = s.days[k] || 0, sv = s.svc[k] || 0;
        s.mon[k] = { d, w:0, a:0 };
        if (sv > d) s.mon[k].x = sv - d;
      });
      s.monV = 1;
    }
    const monLimit = dayKey(new Date(Date.now() - 400 * 86400000));
    Object.keys(s.mon || {}).forEach(k => { if (k < monLimit) delete s.mon[k]; });
    // v10 : jours récupérés depuis le compte en ligne (téléphone neuf) : le jour le plus rempli gagne
    try {
      const ib = JSON.parse(localStorage.getItem('routia_mon_inbox') || 'null');
      if (ib && typeof ib === 'object') {
        const tt = v => (v.d || 0) + (v.w || 0) + (v.a || 0) + (v.x || 0);
        s.mon = s.mon || {};
        Object.keys(ib).forEach(k => { if (k >= monLimit && (!s.mon[k] || tt(ib[k]) > tt(s.mon[k]))) s.mon[k] = ib[k]; });
        s.acc = Object.assign(s.acc || {}, ib);
        localStorage.removeItem('routia_mon_inbox');
      }
    } catch {}
    rebuild(s);
    save(s);
    return s;
  }

  /* Ferme le segment en cours (à l'instant présent) et l'ajoute aux périodes */
  function bank(s, end) {
    end = end || Date.now();
    const start = liveStart(s);
    if (s.running && s.startedAt) pushSession(s, s.mode, start, end, { src: s.src });
    else if (s.accum > 0) pushSession(s, s.mode, Date.now() - s.accum * 1000, Date.now(), { src: s.src });
    s.accum = 0; s.startedAt = null; s.running = false; s.src = null;
    sortSessions(s); rebuild(s);
  }

  /* Retire le créneau [a, b] des périodes existantes (les coupe si besoin) */
  function carve(s, a, b) {
    const out = [];
    s.sessions.forEach(x => {
      if (x.end <= a || x.start >= b) { out.push(x); return; }
      if (x.start < a) out.push(norm(Object.assign({}, x, { id: newId(), end: a })));
      if (x.end > b) out.push(norm(Object.assign({}, x, { id: newId(), start: b })));
    });
    s.sessions = out;
    // Le segment en cours chevauche le créneau : on le coupe aussi
    if (s.running && s.startedAt) {
      const ls = liveStart(s);
      if (ls < b) {
        if (ls < a) pushSession(s, s.mode, ls, a, { src: s.src });
        s.startedAt = Math.min(Math.max(b, ls), Date.now()); s.accum = 0;
      }
    }
  }

  function check(mode, start, end) {
    if (!MODES[mode]) return 'Type de période inconnu.';
    if (end > Date.now() + 60000) return "La fin ne peut pas être dans le futur.";
    end = Math.min(end, Date.now());
    if (!(start < end)) return "L'heure de fin doit être après l'heure de début.";
    if (end - start < 60000) return 'La période doit durer au moins 1 minute.';
    if (start < midnight()) return "Seules les périodes d'aujourd'hui peuvent être ajoutées.";
    return null;
  }

  const api = {
    MODES, pad,
    state: () => load(),
    elapsed: s => live(s),
    liveStart,
    REST_TYPES,
    /* Type de repos choisi (11h par défaut) */
    setRestType(k) { const s = load(); if (REST_TYPES[k]) { s.restType = k; save(s); } return s; },
    /* Repos en cours : type, début réel, heure de reprise possible (ms) */
    restInfo(s) {
      const key = REST_TYPES[s.restType] ? s.restType : '11', R = REST_TYPES[key];
      const start = liveStart(s);
      return { key, hours: R.h, label: R.label, start, endAt: start + R.h * 3600000 };
    },
    toggle() {
      const s = load();
      if (s.running) { s.accum = live(s); s.startedAt = null; s.running = false; }
      else { s.startedAt = Date.now(); s.running = true; }
      save(s); return s;
    },
    setMode(m) { const s = load(); if (s.mode === m) return s; bank(s); s.mode = m; save(s); return s; },
    stop()     { const s = load(); bank(s); save(s); return s; },
    reset()    { const s = load(); s.accum = 0; s.startedAt = null; s.running = false; save(s); return s; },
    resetAll() { const old = load(), s = blank(); if (old.mon) { s.mon = old.mon; s.monV = 1; } rebuild(s); save(s); return s; },

    /* Ajoute une période passée (ex. pause oubliée). Renvoie un message d'erreur ou null. */
    addPeriod(mode, start, end, extra) {
      const err = check(mode, start, end); if (err) return err;
      end = Math.min(end, Date.now());
      const s = load();
      carve(s, start, end);
      pushSession(s, mode, start, end, Object.assign({ src:'manuel', edited: !(extra && extra.src) }, extra || {}));
      sortSessions(s); rebuild(s); save(s);
      return null;
    },
    /* Modifie une période existante */
    updatePeriod(id, mode, start, end) {
      const err = check(mode, start, end); if (err) return err;
      end = Math.min(end, Date.now());
      const s = load();
      const old = s.sessions.find(x => x.id === id);
      s.sessions = s.sessions.filter(x => x.id !== id);
      carve(s, start, end);
      pushSession(s, mode, start, end, { src: old ? old.src : 'manuel', edited:true });
      sortSessions(s); rebuild(s); save(s);
      return null;
    },
    deletePeriod(id) {
      const s = load();
      s.sessions = s.sessions.filter(x => x.id !== id);
      rebuild(s); save(s); return s;
    },
    /* Chrono auto : passe dans le mode « mode » à partir de l'heure « at » (ms) */
    switchAt(mode, at, src) {
      const s = load();
      at = Math.min(at, Date.now());
      if (s.running && s.startedAt) {
        const ls = liveStart(s);
        at = Math.max(at, ls);
        bank(s, at);
      } else bank(s);
      s.mode = mode; s.startedAt = at; s.accum = 0; s.running = true; s.src = src || 'auto';
      save(s); return s;
    },
    /* Natif : arrête le chrono à une heure passée (camion coupé, tachygraphe hors ligne) */
    stopAt(at) {
      const s = load();
      if (s.running && s.startedAt) { bank(s, Math.min(Math.max(at, liveStart(s)), Date.now())); save(s); }
      return s;
    },
    /* Change le type du segment en cours sans toucher à son heure de début */
    convertCurrent(mode) {
      const s = load();
      if (MODES[mode]) { s.mode = mode; s.src = 'corrige'; save(s); }
      return s;
    },

    /* v7.1 : journée de travail en cours, depuis la fin du dernier repos d'au moins 9h
       (ou un trou de 9h sans chrono). Durées en secondes. null pendant un repos ou sans journée en cours. */
    shift(s) {
      s = s || load();
      const now = Date.now(), H = 3600000, REST = 9 * H - 5 * 60000, BRK = 15 * 60000;
      if (s.running && s.mode === 'rest') return null;
      let L = (s.hist || []).concat(s.sessions || []).map(x => ({ mode: x.mode, start: x.start, end: Math.min(x.end, now) }));
      if (s.running && s.startedAt) L.push({ mode: s.mode, start: liveStart(s), end: now });
      L = L.filter(x => x.end > now - 40 * H && x.end > x.start).sort((a, b) => a.start - b.start);
      let start = null, prevEnd = null;
      L.forEach(x => {
        if (x.mode === 'rest') { if (x.end - x.start >= REST) start = null; prevEnd = Math.max(prevEnd || 0, x.end); return; }
        if (prevEnd != null && x.start - prevEnd >= REST) start = null;
        if (start == null) start = x.start;
        prevEnd = Math.max(prevEnd || 0, x.end);
      });
      if (start == null || (!s.running && now - prevEnd >= REST) || now - start > 24 * H) return null;
      const nightOv = (a, b) => { const d = new Date(a); d.setHours(0, 0, 0, 0); for (let t = d.getTime(); t < b; t += 24 * H) if (a < t + 5 * H && b > t) return true; return false; };
      let work = 0, pauseTot = 0, run = 0, runStart = null, night = false, last = start;
      L.filter(x => x.end > start).forEach(x => {
        const a = Math.max(x.start, start), b = x.end;
        if (a - last >= BRK) { pauseTot += a - last; run = 0; runStart = null; }      // trou sans chrono = pause
        // v8.1 : temps de service = conduite + autres travaux + temps à disposition (Code des transports, TRM)
        if (x.mode === 'drive' || x.mode === 'work' || x.mode === 'dispo') {
          work += b - a; run += b - a; if (runStart == null) runStart = a;
          if (!night && nightOv(a, b)) night = true;
        } else if ((x.mode === 'pause' || x.mode === 'rest') && b - a >= BRK) { pauseTot += b - a; run = 0; runStart = null; }
        last = Math.max(last, b);
      });
      return { start, work: Math.round(work / 1000), run: Math.round(run / 1000), runStart, pauseTot: Math.round(pauseTot / 1000), night };
    },

    /* v8.6 : temps de service de la semaine (lundi → maintenant), en secondes, et limite choisie */
    weekService(s) {
      s = s || load();
      const now = new Date(), dow = (now.getDay() + 6) % 7, svc = s.svc || {};
      const monday = new Date(now); monday.setHours(0,0,0,0); monday.setDate(now.getDate() - dow);
      let t = 0;
      for (let i = 0; i < dow; i++) t += svc[dayKey(new Date(monday.getTime() + i * 86400000))] || 0;
      t += svc[today()] || 0;
      if (s.running && (s.mode === 'drive' || s.mode === 'work' || s.mode === 'dispo')) t += Math.min(live(s), Math.round((Date.now() - midnight()) / 1000));
      return t;
    },
    SVC_CATS: { '56': 'Longue distance (grand routier)', '52': 'Courte distance', '48': 'Messagerie' },
    svcMax() { let v = '52'; try { v = localStorage.getItem('routia_svc_cat') || '52'; } catch {} return (['56','52','48'].includes(v) ? +v : 52) * 3600; },
    setSvcCat(v) { try { localStorage.setItem('routia_svc_cat', String(v)); } catch {} },

    /* v8.8 : bilan d'un mois ('AAAA-MM') : jours avec du temps de service et totaux, en secondes.
       d = conduite, w = travail, a = disponibilité, x = travail + dispo non détaillés (avant la v8.8) */
    month(ym, s) {
      s = s || load();
      const mon = s.mon || {}, [Y, M] = ym.split('-').map(Number), n = new Date(Y, M, 0).getDate();
      const KEYS = { drive:'d', work:'w', dispo:'a' };
      const run = s.running && s.startedAt && KEYS[s.mode] ? Math.min(live(s), Math.round((Date.now() - midnight()) / 1000)) : 0;
      const days = [], tot = { d:0, w:0, a:0, x:0, svc:0, n:0, nt:0, nlack:0 };
      for (let i = 1; i <= n; i++) {
        const k = Y + '-' + pad(M) + '-' + pad(i);
        const e = Object.assign({ d:0, w:0, a:0, x:0 }, mon[k] || {});
        const hadNt = e.nt != null; e.nt = e.nt || 0;
        if (k === today() && run) { e[KEYS[s.mode]] += run; e.nt += Math.round(nightMs(Date.now() - run * 1000, Date.now()) / 1000); }
        e.k = k; e.svc = e.d + e.w + e.a + e.x;
        if (e.svc > 0) { days.push(e); tot.n++; if (!hadNt && !(k === today())) tot.nlack++; }
        ['d','w','a','x','svc','nt'].forEach(f => tot[f] += e[f]);
      }
      return { days, tot };
    },
    /* Mois qui ont des données (le mois en cours toujours en premier) */
    months(s) {
      s = s || load();
      const cur = today().slice(0, 7), set = new Set([cur]);
      Object.keys(s.mon || {}).forEach(k => { const v = s.mon[k]; if (v.d + v.w + v.a + (v.x || 0) > 0) set.add(k.slice(0, 7)); });
      return [...set].sort().reverse();
    },
    /* Totaux en direct (secondes) */
    totals(s) {
      const d = live(s), drv = s.mode === 'drive' ? d : 0;
      const now = new Date();
      const dow = (now.getDay() + 6) % 7;                  // lundi = 0
      const monday = new Date(now); monday.setHours(0,0,0,0); monday.setDate(now.getDate() - dow);
      let week = 0, prev = 0;
      const week_days = [];
      for (let i = 0; i < 7; i++) {
        const k = dayKey(new Date(monday.getTime() + i * 86400000));
        const v = (s.days[k] || 0) + (i === dow ? drv : 0);
        week_days.push(v); week += v;
        prev += s.days[dayKey(new Date(monday.getTime() - (7 - i) * 86400000))] || 0;
      }
      /* v10.9 : compteurs lus sur le tachygraphe aujourd'hui = base ; on n'ajoute que la conduite faite depuis la lecture */
      let tc = null;
      try { tc = JSON.parse(localStorage.getItem('routia_tachy_totals')); } catch {}
      if (tc && !(tc.at <= Date.now() && dayKey(new Date(tc.at)) === today())) tc = null;
      let after = 0, broke = false;
      if (tc) {
        const L = (s.sessions || []).map(x => ({ mode: x.mode, start: x.start, end: x.end }));
        if (s.running && s.startedAt) L.push({ mode: s.mode, start: liveStart(s), end: Date.now() });
        L.filter(x => x.end > tc.at).forEach(x => {
          if (x.mode === 'drive') after += (x.end - Math.max(x.start, tc.at)) / 1000;
          else if ((x.mode === 'pause' || x.mode === 'rest') && x.end - x.start >= 45 * 60000) broke = true;
        });
        after = Math.round(after);
        if (tc.day != null) { week += tc.day + after - week_days[dow]; week_days[dow] = tc.day + after; }
        if (tc.week != null) week = tc.week + after;
        if (tc.fortnight != null) prev = Math.max(0, tc.fortnight + after - week);
      }
      /* Extension à 10h : autorisée 2 fois par semaine (lundi → dimanche).
         Un jour déjà passé de la semaine avec plus de 9h de conduite compte comme une extension. */
      const NINE = 9*3600, TEN = 10*3600;
      const extUsedBefore = week_days.slice(0, dow).filter(v => v > NINE).length;
      const extLeft = Math.max(0, 2 - extUsedBefore);           // extensions encore possibles (aujourd'hui compris)
      const dailyNow = tc && tc.day != null ? tc.day + after : (s.days[today()] || 0) + drv;
      const extToday = dailyNow > NINE && extLeft > 0;           // aujourd'hui est en extension
      return {
        dailyMax: extToday ? TEN : NINE,
        extLeft, extToday,
        continuous: tc && tc.continuous != null && !broke ? tc.continuous + after : s.continuous + drv,
        daily: dailyNow,
        weekly: week,
        biweekly: week + prev,
        pauseToday: (s.pauseToday[today()] || 0) + (s.mode === 'pause' ? d : 0),
        weekDays: week_days, todayIdx: dow,
      };
    },
    /* v10.4 : activités lues sur la carte conducteur. La carte fait foi sur les jours qu'elle couvre.
       list = [{ mode:'drive'|'work'|'dispo'|'rest', start, end }] (ms). Renvoie le nombre de jours mis à jour. */
    importCard(list) {
      const s = load(), t0 = midnight(), now = Date.now();
      const clean = list.filter(x => MODES[x.mode] && x.end > x.start && x.start < now)
        .map(x => ({ mode: x.mode === 'rest' && x.end - x.start < 3 * 3600000 ? 'pause' : x.mode, start: x.start, end: Math.min(x.end, now) }))
        .sort((a, b) => a.start - b.start);
      if (!clean.length) return 0;
      const from = clean[0].start, to = clean[clean.length - 1].end;
      const midnightOf = t => { const d = new Date(t); d.setHours(0,0,0,0); return d; };
      s.mon = s.mon || {}; s.svc = s.svc || {}; s.days = s.days || {};
      const limit = dayKey(new Date(now - 21 * 86400000));
      let n = 0;
      for (const d = midnightOf(from); d.getTime() < t0; d.setDate(d.getDate() + 1)) {
        const a = d.getTime(), nx = new Date(d); nx.setDate(nx.getDate() + 1);
        const b = nx.getTime(), r = { d:0, w:0, a:0, nt:0 }, K = { drive:'d', work:'w', dispo:'a' };
        let known = 0;
        clean.forEach(x => { const o = Math.min(x.end, b) - Math.max(x.start, a); if (o <= 0) return; known += o; if (K[x.mode]) { r[K[x.mode]] += o / 1000; r.nt += nightMs(Math.max(x.start, a), Math.min(x.end, b)) / 1000; } });
        if (!known) continue;
        const k = dayKey(d), sv = Math.round(r.d + r.w + r.a);
        /* journée incomplète sur la carte (carte retirée, début ou fin d'historique) : on ne réduit pas ce qui est déjà noté */
        const old = s.mon[k], oldT = old ? old.d + old.w + old.a + (old.x || 0) : 0;
        if (known < b - a - 60000 && oldT > sv) continue;
        s.mon[k] = { d: Math.round(r.d), w: Math.round(r.w), a: Math.round(r.a), nt: Math.round(r.nt) };
        if (k >= limit) { s.days[k] = s.mon[k].d; s.svc[k] = sv; }
        n++;
      }
      /* Périodes récentes : la carte remplace ce qui est noté aux mêmes heures ; les trous de la carte ne touchent à rien */
      const cut = (arr) => clean.reduce((list, c) => {
        const out = [];
        list.forEach(x => {
          if (x.end <= c.start || x.start >= c.end) { out.push(x); return; }
          if (x.start < c.start) out.push(Object.assign({}, x, { id: newId(), end: c.start }));
          if (x.end > c.end) out.push(Object.assign({}, x, { id: newId(), start: c.end }));
        });
        return out;
      }, arr);
      const h48 = now - 48 * 3600000;
      s.hist = cut(s.hist || []).concat(clean.filter(x => x.start < t0 && x.end > h48).map(x => ({ mode: x.mode, start: x.start, end: Math.min(x.end, t0) })))
        .filter(x => x.end > h48 && x.end > x.start).sort((a, b) => a.start - b.start);
      s.sessions = cut(s.sessions).map(norm);
      clean.filter(x => x.end > t0).forEach(x => pushSession(s, x.mode, Math.max(x.start, t0), x.end, { src:'carte' }));
      if (s.running && s.startedAt && liveStart(s) < to) { s.startedAt = Math.min(to, now); s.accum = 0; }
      /* Conduite continue héritée d'avant minuit */
      if (from < t0) {
        let cont = 0, split = false, prev = from;
        clean.filter(x => x.start < t0).forEach(x => {
          const d = (Math.min(x.end, t0) - x.start) / 1000;
          if (x.start - prev >= 45 * 60000) { cont = 0; split = false; }
          prev = Math.min(x.end, t0);
          if (x.mode === 'drive') cont += d;
          else if (x.mode === 'rest' || x.mode === 'pause') {
            if (x.mode === 'rest' || d >= 45*60 || (split && d >= 30*60)) { cont = 0; split = false; }
            else if (d >= 15*60) split = true;
          }
        });
        s.base = { day: today(), cont: Math.round(cont), split };
      }
      if (to > t0) n++;
      sortSessions(s); rebuild(s); save(s);
      return n;
    },
    init,
  };
  return api;
})();
