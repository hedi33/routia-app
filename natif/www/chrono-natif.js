/* ROUTIA natif : le chrono manuel est caché, un petit lien l'ouvre pour ceux qui n'ont pas le Bluetooth. */
(() => {
  const top = window.parent;
  if (!top.Capacitor || !top.Capacitor.isNativePlatform()) return;
  const mini = !!document.getElementById('modes');
  const manual = () => { try { return localStorage.getItem('routia_manuel') === '1'; } catch { return false; } };
  const style = document.createElement('style');
  style.textContent = `#notifCard{display:none!important}
    body.sans-manuel .mode-bar, body.sans-manuel #timerCard, body.sans-manuel #autoCard,
    body.sans-manuel .modes, body.sans-manuel .main{display:none!important}
    #natifBox{text-align:center;padding:8px 4px 12px}
    #natifBox .go{width:100%;border:none;border-radius:12px;background:#FFAA00;color:#000;font-weight:800;padding:12px;font-size:14px}
    #natifBox .lien{background:none;border:none;color:#8A9BBE;text-decoration:underline;font-size:12px;margin-top:10px}`;
  document.head.appendChild(style);
  const box = document.createElement('div');
  box.id = 'natifBox';
  box.innerHTML = '<button class="go">📡 Connecter mon tachygraphe</button><button class="lien"></button>';
  const [go, link] = box.querySelectorAll('button');
  go.onclick = () => top.openTachy('');
  link.onclick = () => {
    /* en quittant le manuel, on arrête le chrono pour qu'il ne tourne pas caché */
    if (manual()) { RSE.stop(); localStorage.setItem('routia_manuel', '0'); } else localStorage.setItem('routia_manuel', '1');
    update();
  };
  const anchor = document.querySelector('.mode-bar') || document.getElementById('modes');
  anchor.before(box);
  function update() {
    let v = null; try { v = JSON.parse(localStorage.getItem('routia_tachy_view')); } catch {}
    const live = !!(v && v.d && Date.now() - v.at < 120000);
    document.body.classList.toggle('sans-manuel', live || !manual());
    details(live, v);
    box.hidden = live;
    go.hidden = manual();
    link.textContent = manual() ? 'Masquer le chrono manuel' : 'Pas de Bluetooth ? Ouvrir le chrono manuel';
  }
  /* ── Plus de données et infractions (onglet Chrono seulement) ── */
  const more = document.createElement('div'), faults = document.createElement('div');
  if (!mini) { const view = document.getElementById('tachyView'); view.after(more); document.getElementById('autoCard').after(faults); }
  const f = m => { m = Math.max(0, Math.round(m)); return Math.floor(m / 60) + 'h' + String(m % 60).padStart(2, '0'); };
  const when = t => new Date(t).toLocaleDateString('fr-FR', { weekday:'short', day:'numeric', month:'short' });
  const row = (a, b) => `<div style="display:flex;justify-content:space-between;gap:10px;font-size:13px;padding:6px 0;border-bottom:1px solid var(--border)"><span style="font-size:12px;color:#8A9BBE">${a}</span><b>${b}</b></div>`;
  const card = (title, body) => `<div class="tv" style="background:var(--s1);border:1px solid var(--border);border-radius:16px;padding:14px;margin-bottom:10px"><b>${title}</b>${body}</div>`;
  const TYPES = {
    cont: ['Conduite continue dépassée', v => f(v) + ' au lieu de 4h30'], day: ['Conduite du jour dépassée', v => f(v) + ' au lieu de 10h'],
    ext: ['3e journée de plus de 9h', v => f(v) + ' de conduite (2 extensions max)'], week: ['Conduite de la semaine dépassée', v => f(v) + ' au lieu de 56h'],
    fortnight: ['Conduite sur 2 semaines dépassée', v => f(v) + ' au lieu de 90h'], run: ['Plus de 6h de service sans pause', v => f(v) + ' d\'affilée'],
    svc: ['Service du jour dépassé', v => f(v) + ' de service'], pause: ['Pause insuffisante après 9h', v => f(v) + ' au lieu de 45 min'],
    amp: ['Amplitude de plus de 15h', v => f(v) + ' d\'amplitude'],
    rest: ['Repos journalier trop court', v => f(v) + ' au lieu de 9h minimum dans les 24h'],
    reduced: ['Plus de 3 repos réduits', v => v + 'e repos réduit depuis le dernier repos hebdo'],
    late: ['Repos hebdomadaire en retard', v => f(v) + ' depuis le précédent (144h max)'],
    twice: ['Deux repos hebdo réduits d\'affilée', v => 'le second dure ' + f(v) + ' (45h attendues)'],
    comp: ['Compensation de repos non prise', v => f(v) + ' à rattraper']
  };
  function details(live, v) {
    if (mini) return;
    let h = '';
    if (live) {
      const d = v.d, s = RSE.state(), W = RSE.shift(s), T = RSE.totals(s);
      let r = '';
      if (W) r += row('Début de journée', new Date(W.start).toLocaleTimeString('fr-FR', { hour:'2-digit', minute:'2-digit' })) + row('Amplitude', f((Date.now() - W.start) / 60000))
        + row('Pauses de la journée', f(W.pauseTot / 60)) + row('Service sans pause', f(W.run / 60));
      r += row('Service de la semaine', f(RSE.weekService(s) / 60) + ' / ' + RSE.svcMax() / 3600 + 'h');
      if (d.breaks != null) r += row('Pause cumulée (tachy)', f(d.breaks));
      if (d.shiftLeft != null) r += row('Conduite restante sur la journée', f(d.shiftLeft));
      if (d.weekLeft != null) r += row('Conduite restante cette semaine', f(d.weekLeft));
      if (d.untilDailyRest != null) r += row('Avant le repos journalier', f(d.untilDailyRest));
      if (d.untilWeeklyRest != null) r += row('Avant le repos hebdo', f(d.untilWeeklyRest));
      r += row('Extensions à 10h restantes', T.extLeft + ' sur 2');
      if (d.card2 != null) r += row('2e conducteur', d.card2 ? 'Oui' : 'Non');
      if (d.vin) r += row('Véhicule (VIN)', d.vin);
      h = card('📋 Détails', r);
    }
    more.innerHTML = h;
    let list = []; try { list = JSON.parse(localStorage.getItem('routia_infractions')) || []; } catch {}
    list.sort((a, b) => b.at - a.at);
    faults.innerHTML = card('🚨 Infractions repérées', (list.length
      ? list.slice(0, 20).map(x => { const t = TYPES[x.type]; return t ? `<div style="padding:8px 0;border-bottom:1px solid var(--border)"><div style="color:#FF5566;font-weight:700;font-size:13px">${t[0]}</div><div style="font-size:12px;color:#8A9BBE">${when(x.at)} · ${t[1](x.value)}</div></div>` : ''; }).join('')
      : '<div style="font-size:12px;color:#8A9BBE;margin-top:8px;color:#00E87A">✅ Aucune repérée</div>')
      + '<div style="font-size:12px;color:#8A9BBE;margin-top:8px;font-size:10.5px">Indicatif, sans les dérogations. Importe ta carte (.ddd) dans Tachygraphe pour les jours sans connexion. La carte conducteur et le tachygraphe font foi.</div>');
  }

  /* ── Fin de journée : récap dans une fenêtre, puis rangé en bas de l'écran ── */
  if (!mini) {
    const H = 3600000, W = ['drive', 'work', 'dispo'];
    const get = k => { try { return JSON.parse(localStorage.getItem(k)) || []; } catch { return []; } };
    const hm = t => t ? new Date(t).toLocaleTimeString('fr-FR', { hour:'2-digit', minute:'2-digit' }) : '—';
    const long = t => new Date(t).toLocaleDateString('fr-FR', { weekday:'long', day:'numeric', month:'long' });
    const css = document.createElement('style');
    css.textContent = `#finBtn{width:100%;border:none;border-radius:12px;background:#00E87A;color:#000;font-weight:800;padding:13px;font-size:14px;margin:4px 0 10px}
      #finFond{position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:99999;display:flex;align-items:center;justify-content:center;padding:18px}
      #finBox{width:100%;max-width:420px;max-height:85vh;overflow:auto;background:#0E1424;border:1px solid var(--border);border-radius:18px;padding:18px}
      #finBox .ok,#finBox .non{width:100%;border:none;border-radius:12px;padding:12px;font-weight:800;font-size:14px;margin-top:10px}
      #finBox .ok{background:#00E87A;color:#000} #finBox .non{background:none;color:#8A9BBE}
      .neuf{animation:neuf 1.2s ease 2}@keyframes neuf{50%{box-shadow:0 0 0 3px #00E87A}}`;
    document.head.appendChild(css);
    const btn = document.createElement('button');
    btn.id = 'finBtn'; btn.textContent = '🏁 C\'est ma fin de journée';
    box.before(btn);
    const archive = document.createElement('div');
    archive.id = 'finArchive';
    document.getElementById('autoCard').parentNode.appendChild(archive);

    /* La journée en cours : les périodes travaillées depuis le dernier repos d'au moins 9h, pas encore validées */
    function journee() {
      const s = RSE.state(), now = Date.now(), done = Math.max(0, ...get('routia_bilans').map(b => b.valide));
      const L = get('routia_histo').concat(s.hist || [], s.sessions || []).map(x => ({ mode: x.mode, start: x.start, end: x.end }));
      if (s.running && s.startedAt) L.push({ mode: s.mode, start: RSE.liveStart(s), end: now });
      const w = L.filter(x => W.includes(x.mode) && x.end > x.start && x.end > done).map(x => Object.assign(x, { start: Math.max(x.start, done) }))
        .sort((a, b) => a.start - b.start);
      let day = [], end = 0;
      w.forEach(x => { if (end && x.start - end >= 9 * H) day = []; day.push(x); end = Math.max(end, x.end); });
      if (day.length && now - end > 15 * H) day = [];
      const r = { drive: 0, work: 0, dispo: 0, start: null, end: null, pause: null };
      let upTo = 0;
      day.forEach(x => { const d = x.end - Math.max(x.start, upTo); if (d > 0) { r[x.mode] += d / 60000; upTo = x.end; } });
      if (day.length) { r.start = day[0].start; r.end = upTo; r.pause = Math.max(0, (r.end - r.start) / 60000 - r.drive - r.work - r.dispo); }
      /* compteur du tachy et totaux du compte : on garde le plus rempli */
      const d0 = new Date(), today = d0.getFullYear() + '-' + RSE.pad(d0.getMonth() + 1) + '-' + RSE.pad(d0.getDate());
      if (!done || new Date(done).toDateString() !== d0.toDateString()) {
        const m = (s.mon || {})[today];
        if (m) ['drive', 'work', 'dispo'].forEach((k, i) => { r[k] = Math.max(r[k], m[['d', 'w', 'a'][i]] / 60); });
        r.drive = Math.max(r.drive, RSE.totals(s).daily / 60);
      }
      r.service = r.drive + r.work + r.dispo;
      return r;
    }
    const lignes = b => row('Début', hm(b.start)) + row('Fin', hm(b.end)) + row('🚛 Conduite', f(b.drive)) + row('⚒ Travail', f(b.work))
      + row('▨ Disponibilité', f(b.dispo)) + row('⏸ Pauses', b.pause == null ? '—' : f(b.pause)) + row('Service total', f(b.service))
      + row('Amplitude', b.start ? f((b.end - b.start) / 60000) : '—');
    const fautes = b => b.fautes.length
      ? b.fautes.map(x => TYPES[x.type] ? `<div style="font-size:12px;color:#FF5566;padding-top:6px">🚨 ${TYPES[x.type][0]} : ${TYPES[x.type][1](x.value)}</div>` : '').join('')
      : '<div style="font-size:12px;color:#00E87A;padding-top:8px">✅ Aucune infraction repérée</div>';
    function ranger(neuf) {
      const L = get('routia_bilans').sort((a, b) => b.valide - a.valide).slice(0, 14);
      archive.innerHTML = L.length ? card('🗂 Mes journées terminées', L.map((b, i) =>
        `<details ${neuf && !i ? 'open class="neuf"' : ''} style="border-radius:10px;margin-top:8px"><summary style="font-size:13px;padding:6px 0">${long(b.start || b.valide)} · ${f(b.service)} de service</summary>${lignes(b)}${fautes(b)}</details>`).join('')) : '';
    }
    btn.onclick = () => {
      const b = journee(), from = new Date(b.start || Date.now()).setHours(0, 0, 0, 0);
      b.fautes = get('routia_infractions').filter(x => x.at >= (b.start ? from : new Date().setHours(0, 0, 0, 0)));
      const fond = document.createElement('div');
      fond.id = 'finFond';
      fond.innerHTML = `<div id="finBox"><b>🏁 Récap de ta journée</b><div style="font-size:12px;color:#8A9BBE;margin-bottom:8px">${long(b.start || Date.now())}</div>${lignes(b)}${fautes(b)}
        <button class="ok">✅ Valider ma fin de journée</button><button class="non">Annuler</button></div>`;
      document.body.appendChild(fond);
      fond.querySelector('.non').onclick = () => fond.remove();
      fond.querySelector('.ok').onclick = async () => {
        RSE.stop();
        const valide = Date.now(), L = get('routia_bilans');
        L.push(Object.assign({ id: valide, valide }, b));
        localStorage.setItem('routia_bilans', JSON.stringify(L.slice(-60)));
        const pop = fond.querySelector('#finBox');
        fond.style.pointerEvents = 'none';
        try {
          fond.animate([{ background: 'rgba(0,0,0,.75)' }, { background: 'rgba(0,0,0,0)' }], { duration: 700, fill: 'forwards' });
          await pop.animate([{ transform: 'none', opacity: 1 }, { transform: `translateY(${window.innerHeight * .55}px) scale(.15)`, opacity: .2 }],
            { duration: 700, easing: 'cubic-bezier(.5,0,.8,.4)', fill: 'forwards' }).finished;
        } catch {}
        fond.remove();
        ranger(true); update(); btn.hidden = true;
        archive.scrollIntoView({ behavior: 'smooth', block: 'end' });
      };
    };
    ranger(false);
    const voir = () => { btn.hidden = journee().service < 1; };
    voir(); setInterval(voir, 5000);
  }

  update();
  setInterval(update, 1000);
  window.addEventListener('storage', update);
})();
