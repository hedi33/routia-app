/* ROUTIA — analyse des activités (CE 561/2006 et temps de service). Les dérogations ne sont pas prises en compte.
   Entrée : périodes { mode, start, end } (ms). Tout ce qui n'est pas conduite/travail/dispo compte comme repos. */
(() => {
  const H = 3600000, MIN = 60000, DAY = 24 * H, W = ['drive', 'work', 'dispo'];
  const pad = n => String(n).padStart(2, '0');
  const ymd = t => { const d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const monday = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d.getTime(); };
  const addDays = (t, n) => { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); };
  const night = (a, b) => { const d = new Date(a); d.setHours(0, 0, 0, 0); for (let t = d.getTime(); t < b; t += DAY) if (a < t + 5 * H && b > t) return true; return false; };

  function analyse(list, end) {
    const work = list.filter(x => W.includes(x.mode) && x.end > x.start).sort((a, b) => a.start - b.start);
    const out = {};
    if (!work.length) return [];
    end = Math.max(end || 0, work[work.length - 1].end);
    const add = (type, at, value, key) => {
      const k = type + (key || ymd(at));
      if (!out[k] || value > out[k].value) out[k] = { key: k, type, at, value: Math.round(value) };
    };
    /* repos = trous entre les périodes travaillées */
    const rests = [];
    let last = work[0].end;
    work.slice(1).forEach(x => { if (x.start - last >= MIN) rests.push({ start: last, end: x.start }); last = Math.max(last, x.end); });
    if (end - last >= MIN) rests.push({ start: last, end });
    const len = r => r.end - r.start;

    /* journées : séparées par un repos d'au moins 9h */
    const days = [[]];
    work.forEach((x, i) => { if (i && x.start - work[i - 1].end >= 9 * H - 5 * MIN) days.push([]); days[days.length - 1].push(x); });
    const ext = {}, weeks = {};
    let cont = 0, split = false, prev = null;
    days.forEach(d => {
      const from = d[0].start, to = d[d.length - 1].end;
      let drive = 0, service = 0, run = 0, maxRun = 0, breaks = 0, isNight = false, p = from;
      cont = 0; split = false;
      d.forEach(x => {
        const gap = x.start - p, t = x.end - x.start;
        if (gap >= 45 * MIN || (split && gap >= 30 * MIN)) { cont = 0; split = false; } else if (gap >= 15 * MIN) split = true;
        if (gap >= 15 * MIN) { breaks += gap; run = 0; }
        service += t; run += t; maxRun = Math.max(maxRun, run); isNight = isNight || night(x.start, x.end);
        if (x.mode === 'drive') {
          drive += t; cont += t;
          if (cont > 4.5 * H + MIN) add('cont', x.start, cont / MIN);
          const k = monday(x.start); weeks[k] = (weeks[k] || 0) + t;
        }
        p = x.end;
      });
      if (drive > 10 * H) add('day', from, drive / MIN);
      if (drive > 9 * H) { const k = monday(from); ext[k] = (ext[k] || 0) + 1; if (ext[k] > 2) add('ext', from, drive / MIN); }
      const max = isNight ? 10 * H : 12 * H;
      if (service > max) add('svc', from, service / MIN);
      if (maxRun > 6 * H) add('run', from, maxRun / MIN);
      if (service > 9 * H && breaks < 45 * MIN) add('pause', from, breaks / MIN);
      if (to - from > 15 * H) add('amp', from, (to - from) / MIN);
    });

    /* semaines et quinzaines */
    Object.keys(weeks).map(Number).forEach(k => {
      if (weeks[k] > 56 * H) add('week', k, weeks[k] / MIN);
      const two = weeks[k] + (weeks[addDays(k, -7)] || 0);
      if (two > 90 * H) add('fortnight', k, two / MIN);
    });

    /* repos journalier : 9h au moins dans les 24h qui suivent la fin du repos précédent */
    let S = null, reduced = 0;
    const long = rests.filter(r => len(r) >= 9 * H - 5 * MIN);
    for (let i = 0; i < long.length; i++) {
      const r = long[i];
      if (S != null) {
        if (r.start > S + 15 * H + 5 * MIN && end >= S + DAY) {
          const best = Math.max(0, ...rests.filter(x => x.start >= S && x.start < S + DAY).map(x => Math.min(x.end, S + DAY) - x.start));
          add('rest', S, best / MIN);
        }
        const inDay = Math.min(r.end, S + DAY) - r.start;
        const split3 = rests.some(x => x.start >= S && x.end <= r.start && len(x) >= 3 * H);
        if (len(r) >= 24 * H) reduced = 0;
        else if (inDay < 11 * H - 5 * MIN && !split3 && ++reduced > 3) add('reduced', r.start, reduced);
      } else if (len(r) >= 24 * H) reduced = 0;
      S = r.end;
    }
    if (S != null && end >= S + DAY && !long.some(r => r.start >= S)) {
      const best = Math.max(0, ...rests.filter(x => x.start >= S && x.start < S + DAY).map(x => Math.min(x.end, S + DAY) - x.start));
      add('rest', S, best / MIN);
    }

    /* repos hebdomadaires : au plus tard après 6 périodes de 24h, pas deux réduits d'affilée, compensation */
    const weekly = rests.filter(r => len(r) >= 24 * H);
    weekly.forEach((r, i) => {
      const before = weekly[i - 1];
      if (before && r.start - before.end > 144 * H + 5 * MIN) add('late', r.start, (r.start - before.end) / MIN);
      if (r.end >= end) return;                 // repos pas encore fini
      if (before && len(before) < 45 * H && len(r) < 45 * H) add('twice', r.start, len(r) / MIN);
      if (len(r) < 45 * H) {
        const miss = 45 * H - len(r), limit = addDays(monday(r.start), 28);
        const done = rests.some(x => x.start >= r.end && x.start < limit && (len(x) >= 45 * H ? len(x) >= 45 * H + miss
          : len(x) >= 24 * H ? len(x) >= 24 * H + miss : len(x) >= 9 * H + miss));
        if (!done && end >= limit) add('comp', r.start, miss / MIN);
      }
    });
    const lw = weekly[weekly.length - 1];
    if (lw && lw.end < end && end - lw.end > 144 * H + 5 * MIN) add('late', end, (end - lw.end) / MIN, ymd(lw.end));
    return Object.values(out);
  }

  /* ── Historique gardé 56 jours, et journal des infractions ── */
  const get = k => { try { return JSON.parse(localStorage.getItem(k)) || []; } catch { return []; } };
  const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  /* Ajoute des périodes : elles remplacent ce qui était noté aux mêmes heures */
  function memorise(periods) {
    let h = get('routia_histo');
    periods.filter(x => x.end > x.start).forEach(n => {
      const next = [];
      h.forEach(x => {
        if (x.end <= n.start || x.start >= n.end) return next.push(x);
        if (x.start < n.start) next.push({ mode: x.mode, start: x.start, end: n.start });
        if (x.end > n.end) next.push({ mode: x.mode, start: n.end, end: x.end });
      });
      next.push({ mode: n.mode, start: n.start, end: n.end });
      h = next;
    });
    const limit = Date.now() - 56 * DAY;
    h = h.filter(x => x.end > limit).sort((a, b) => a.start - b.start);
    put('routia_histo', h);
    return h;
  }
  function record(found) {
    const list = get('routia_infractions'), limit = Date.now() - 56 * DAY;
    found.forEach(n => {
      const old = list.find(x => x.key === n.key);
      if (!old) list.push(n); else if (n.value > old.value) old.value = n.value;
    });
    put('routia_infractions', list.filter(x => x.at > limit));
  }
  const api = { analyse, memorise, record,
    periods(list, now) { record(analyse(memorise(list), now)); } };
  if (typeof window !== 'undefined') window.ROUTIA_ANALYSE = api; else module.exports = api;
})();
