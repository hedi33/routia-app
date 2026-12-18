/* v10.29 : paie estimée du mois, calculée toute seule à partir des heures de service du chrono (qui suit le tachy).
   Même logique d'heures supplémentaires que paie.html : heures majorées à +25 % jusqu'à 43 h/semaine, à +50 % au-delà.
   Affichage seul : ne modifie rien dans le chrono, ne touche pas au Bluetooth. */
(function () {
  const KEY = 'routia_pay_cfg';
  const pad = n => String(n).padStart(2, '0');
  const dayKey = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const rd = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch { return d; } };
  const num = v => { const x = parseFloat(String(v == null ? '' : v).replace(',', '.').replace(/\s/g, '')); return isFinite(x) && x >= 0 ? x : null; };
  const WEEKS_PER_MONTH = 52 / 12;
  const PALIER = 43;                                   // au-delà : +50 %

  /* Réglages : taux horaire brut, part nette, seuil des heures sup (35 ou 39 h), heures au contrat, décompte */
  function cfg() {
    const c = rd(KEY, {}), prof = rd('routia_paie', {}), bul = rd('routia_paie_bulletins', {});
    let taux = num(c.taux);
    if (taux == null) {                                 // à défaut : dernier taux saisi dans la vérif de fiche de paie
      const ks = Object.keys(bul).sort().reverse();
      for (const k of ks) { const t = num(bul[k] && bul[k].taux); if (t) { taux = t; break; } }
    }
    const contrat = num(c.contrat) != null ? num(c.contrat) : (num(prof.contrat) || 0);
    return {
      taux, contrat,
      net: num(c.net) || 78,
      nuit: num(c.nuit) || 0,                           // majoration des heures de nuit (22h-7h), en %, à régler selon ton bulletin
      seuil: [35, 39].includes(+c.seuil) ? +c.seuil : 35,
      decompte: (c.decompte || prof.decompte) === 'semaine' ? 'semaine' : 'mois',
      saisi: { taux: num(c.taux) != null, contrat: num(c.contrat) != null }
    };
  }
  function save(patch) {
    const c = rd(KEY, {});
    try { localStorage.setItem(KEY, JSON.stringify(Object.assign(c, patch))); } catch {}
  }

  /* Jours d'un mois : { 'AAAA-MM-JJ': heures de service }. */
  const cache = {};
  function svcDay(k) {
    const ym = k.slice(0, 7);
    if (!cache[ym]) { const m = RSE.month(ym); cache[ym] = {}; m.days.forEach(e => { cache[ym][e.k] = e.svc / 3600; }); }
    return cache[ym][k] || 0;
  }
  function weeksOf(ym) {                                // semaines lundi → dimanche rattachées au mois de leur jeudi
    const y = +ym.slice(0, 4), m = +ym.slice(5, 7) - 1, list = [];
    const d = new Date(y, m, 1, 12); d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    for (; ; d.setDate(d.getDate() + 7)) {
      const thu = new Date(d); thu.setDate(d.getDate() + 3);
      if (thu.getFullYear() > y || (thu.getFullYear() === y && thu.getMonth() > m)) break;
      if (thu.getMonth() === m) list.push(new Date(d));
    }
    return list;
  }

  /* Calcul pur (testable) : S = heures de service du mois, semaines = heures par semaine (décompte « semaine ») */
  function compute(o) {
    const base = o.seuil * WEEKS_PER_MONTH, cap = PALIER * WEEKS_PER_MONTH;
    const out = { S: o.S, base, cap, h25: 0, h50: 0, paid: 0, floor: false };
    if (o.decompte === 'semaine') {
      const cw = o.contrat * 12 / 52;
      for (const Sw of o.semaines) {
        const Pw = Sw > 0 ? Math.max(Sw, cw) : 0;
        if (Sw > 0 && cw > Sw) out.floor = true;
        out.paid += Pw;
        out.h25 += Math.min(Math.max(Pw - o.seuil, 0), PALIER - o.seuil);
        out.h50 += Math.max(Pw - PALIER, 0);
      }
    } else {
      const P = o.S > 0 ? Math.max(o.S, o.contrat) : 0;
      out.paid = P; out.floor = o.S > 0 && o.contrat > o.S;
      out.h25 = Math.min(Math.max(P - base, 0), cap - base);
      out.h50 = Math.max(P - cap, 0);
    }
    out.hn = Math.max(out.paid - out.h25 - out.h50, 0);          // heures payées au taux normal
    out.nt = o.nuit || 0;                                          // heures de nuit effectuées (22h-7h)
    if (o.taux != null) {
      out.brutNuit = out.nt * o.taux * (o.nuitPc || 0) / 100;      // supplément de nuit
      out.brut = o.taux * (out.hn + out.h25 * 1.25 + out.h50 * 1.5) + out.brutNuit;
      out.net = out.brut * o.net / 100;
    }
    return out;
  }

  function estimate(ym) {
    const c = cfg(), md = RSE.month(ym);
    const semaines = c.decompte === 'semaine'
      ? weeksOf(ym).map(d => { let t = 0; for (let i = 0; i < 7; i++) { const x = new Date(d); x.setDate(d.getDate() + i); t += svcDay(dayKey(x)); } return t; })
      : [];
    const r = compute({ S: md.tot.svc / 3600, seuil: c.seuil, contrat: c.contrat, decompte: c.decompte, semaines, taux: c.taux, net: c.net, nuit: md.tot.nt / 3600, nuitPc: c.nuit });
    r.cfg = c; r.days = md.tot.n; r.nlack = md.tot.nlack;
    return r;
  }
  function reset() { for (const k in cache) delete cache[k]; }

  window.PAY = { cfg, save, compute, estimate, reset, weeksOf };
})();
