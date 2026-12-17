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

  update();
  setInterval(update, 1000);
  window.addEventListener('storage', update);
})();
