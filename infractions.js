/* ROUTIA — Infractions (v10.27)
   Détecte les dépassements des temps de conduite (CE 561/2006) d'après les temps suivis dans ROUTIA :
   - conduite continue de plus de 4h30 sans pause valide (45 min, ou 15 puis 30 min) ;
   - conduite d'une journée de plus de 10 h, ou une 3e journée à plus de 9 h dans la même semaine ;
   - conduite d'une semaine (lundi → dimanche) de plus de 56 h ;
   - conduite sur deux semaines de suite de plus de 90 h.
   Affichage seul : ne touche ni au Bluetooth ni au chrono. Les repos journaliers et hebdomadaires,
   la compensation et les jours sans connexion viendront avec le fichier de la carte conducteur.
   Les dépassements de conduite continue sont gardés dans routia_infractions (les périodes détaillées
   ne sont conservées que 48 h) ; les autres sont recalculés à chaque fois depuis l'archive du mois. */
window.INFR = (() => {
  const KEY = 'routia_infractions';
  const H = 3600, MAXCONT = 4.5 * H, NINE = 9 * H, TEN = 10 * H, WEEK = 56 * H, FORT = 90 * H;
  const WEEKS = 8;                                      // fenêtre affichée
  const pad = n => String(n).padStart(2, '0');
  const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseDay = k => new Date(k + 'T12:00:00');
  const mondayOf = k => { const d = parseDay(k); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return dayKey(d); };
  const addDays = (k, n) => { const d = parseDay(k); d.setDate(d.getDate() + n); return dayKey(d); };
  const fh = sec => { sec = Math.max(0, Math.round(sec)); return Math.floor(sec / 3600) + 'h' + pad(Math.floor(sec % 3600 / 60)); };
  const fx = sec => { sec = Math.max(60, Math.round(sec / 60) * 60); return sec >= 3600 ? fh(sec) : Math.round(sec / 60) + ' min'; };
  const JOURS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
  const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const dayLbl = k => { const d = parseDay(k); return JOURS[d.getDay()] + ' ' + d.getDate() + ' ' + MOIS[d.getMonth()]; };

  /* Conduite de chaque jour (secondes) : archive du mois + jours gardés + conduite en cours aujourd'hui */
  function driveDays(s) {
    const out = {};
    Object.keys(s.mon || {}).forEach(k => { out[k] = (s.mon[k] && s.mon[k].d) || 0; });
    Object.keys(s.days || {}).forEach(k => { out[k] = Math.max(out[k] || 0, s.days[k] || 0); });
    if (s.running && s.startedAt && s.mode === 'drive') {
      const t0 = new Date(); t0.setHours(0, 0, 0, 0);
      const run = Math.min(Math.floor((s.accum || 0) + (Date.now() - s.startedAt) / 1000), Math.round((Date.now() - t0.getTime()) / 1000));
      const k = dayKey(new Date()); out[k] = Math.max(out[k] || 0, (s.days && s.days[k] || 0) + run);
    }
    return out;
  }

  /* Journée, semaine et deux semaines */
  function analyseDays(map, now) {
    const res = [], weeks = {};
    Object.keys(map).forEach(k => { if (map[k] > 0) (weeks[mondayOf(k)] = weeks[mondayOf(k)] || []).push(k); });
    const from = addDays(mondayOf(dayKey(new Date(now))), -7 * (WEEKS - 1));
    Object.keys(weeks).sort().forEach(mon => {
      if (mon < from) return;
      const days = weeks[mon].sort();
      let ext = 0, total = 0;
      days.forEach(k => {
        const v = map[k]; total += v;
        if (v > TEN) { res.push({ key: 'jour-' + k, type: 'jour', ts: parseDay(k).getTime(), value: v - TEN,
          title: 'Conduite du jour dépassée · ' + dayLbl(k), detail: fh(v) + ' de conduite (maximum 10 h)' }); }
        if (v > NINE) {
          ext++;
          if (ext > 2 && v <= TEN) res.push({ key: 'ext-' + k, type: 'ext', ts: parseDay(k).getTime(), value: v - NINE,
            title: ext + 'e journée à plus de 9 h · ' + dayLbl(k), detail: fh(v) + ' de conduite (10 h permis 2 fois par semaine seulement)' });
        }
      });
      const end = addDays(mon, 6);
      if (total > WEEK) res.push({ key: 'sem-' + mon, type: 'sem', ts: parseDay(end).getTime(), value: total - WEEK,
        title: 'Conduite de la semaine dépassée · ' + dayLbl(mon) + ' au ' + dayLbl(end), detail: fh(total) + ' de conduite (maximum 56 h)' });
      const prevMon = addDays(mon, -7);
      if (weeks[prevMon]) {
        const both = total + weeks[prevMon].reduce((t, k) => t + map[k], 0);
        if (both > FORT) res.push({ key: 'quinz-' + mon, type: 'quinz', ts: parseDay(end).getTime(), value: both - FORT,
          title: 'Conduite sur deux semaines dépassée · ' + dayLbl(prevMon) + ' au ' + dayLbl(end), detail: fh(both) + ' de conduite (maximum 90 h)' });
      }
    });
    return res;
  }

  /* Conduite continue, d'après les périodes détaillées (48 h + aujourd'hui) */
  function analysePeriods(s) {
    const L = (s.hist || []).concat(s.sessions || []).map(x => ({ mode: x.mode, start: x.start, end: x.end }));
    if (s.running && s.startedAt) L.push({ mode: s.mode, start: s.startedAt - (s.accum || 0) * 1000, end: Date.now() });
    L.sort((a, b) => a.start - b.start);
    const out = {};
    let cont = 0, split = false, streak = null, prevEnd = null;
    L.forEach(x => {
      const dur = (x.end - x.start) / 1000;
      if (!(dur > 0)) return;
      /* trou non renseigné de plus de 45 min : on ne devine pas, on repart de zéro (pas de fausse alerte) */
      if (prevEnd != null && x.start - prevEnd > 45 * 60000) { cont = 0; split = false; streak = null; }
      if (x.mode === 'drive') {
        if (streak == null) streak = x.start;
        cont += dur;
        if (cont > MAXCONT) out[streak] = cont - MAXCONT;
      } else if (x.mode === 'pause' || x.mode === 'rest') {
        if (x.mode === 'rest' || dur >= 45 * 60 || (split && dur >= 30 * 60)) { cont = 0; split = false; streak = null; }
        else if (dur >= 15 * 60) split = true;
      }
      prevEnd = x.end;
    });
    return { items: out, from: L.length ? L[0].start : null };
  }

  const contItem = (ts, v) => {
    const d = new Date(+ts), h = pad(d.getHours()) + 'h' + pad(d.getMinutes());
    return { key: 'cont-' + ts, type: 'cont', ts: +ts, value: v,
      title: 'Conduite continue dépassée · ' + dayLbl(dayKey(d)) + ' à ' + h, detail: fh(MAXCONT + v) + ' sans pause valide (maximum 4h30)' };
  };
  const stored = () => { try { const a = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(a) ? a : []; } catch { return []; } };

  /* Liste complète, du plus récent au plus ancien ; garde les dépassements de conduite continue */
  function list(s, now) {
    now = now || Date.now();
    const days = analyseDays(driveDays(s), now), P = analysePeriods(s);
    const keep = stored().filter(x => x && x.type === 'cont' && x.ts && (P.from == null || x.ts < P.from));
    const cont = Object.keys(P.items).map(ts => contItem(ts, P.items[ts]));
    const mine = keep.concat(cont).filter(x => x.ts > now - WEEKS * 7 * 86400000);
    try { localStorage.setItem(KEY, JSON.stringify(mine.map(x => ({ key: x.key, type: 'cont', ts: x.ts, value: Math.round(x.value) })))); } catch {}
    return days.concat(mine.map(x => x.title ? x : contItem(x.ts, x.value))).sort((a, b) => b.ts - a.ts);
  }

  return { list, fh, fx, analyseDays, analysePeriods, driveDays, WEEKS };
})();
