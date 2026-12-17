/* ROUTIA natif : la page Tachygraphe passe par le service Android au lieu du Bluetooth du navigateur. */
(() => {
  const top = window.parent;
  if (!top.Capacitor || !top.Capacitor.isNativePlatform()) return;
  const natif = () => top.ROUTIA_NATIF;
  const style = document.createElement('style');
  style.textContent = `#unsupported,#btnDemo,#btnNotFound,#btnReconnect,#btnEvents,#btnRefresh,#btnCardBle,#btnProbe,#swAuto,#swSync{display:none!important}
    #natifList button{width:100%;margin-top:10px}`;
  document.head.appendChild(style);
  const list = document.createElement('div'); list.id = 'natifList';
  const btn = $('btnConnect');
  btn.disabled = false;
  btn.after(list);
  btn.onclick = async () => {
    btn.disabled = true; btn.textContent = 'Recherche en cours (8 s)…'; list.textContent = '';
    try {
      const { devices } = await natif().Tachy.devices();
      if (!devices.length) list.textContent = 'Aucun tachygraphe trouvé : carte insérée, contact mis, puis réessaie.';
      devices.forEach(d => {
        const b = document.createElement('button'); b.className = 'btn sec'; b.textContent = d.name;
        b.onclick = async () => {
          try { await natif().Tachy.start({ address: d.address, name: d.name }); localStorage.setItem('routia_manuel', '0'); RSE.stop(); list.textContent = 'Connexion en cours…'; }
          catch (e) { list.textContent = e.message; }
        };
        list.appendChild(b);
      });
    } catch (e) { list.textContent = e.message; }
    btn.disabled = false; btn.textContent = 'Connecter mon tachygraphe';
  };
  $('btnDisconnect').onclick = async () => { await natif().Tachy.stop(); try { localStorage.removeItem('routia_tachy_view'); } catch {} list.textContent = ''; show('vPrepare'); };
  $('btnVehicle').onclick = () => {
    let v = null; try { v = JSON.parse(localStorage.getItem('routia_tachy_view')); } catch {}
    const d = (v && v.d) || {}, yn = x => x == null ? '—' : x ? 'Oui' : 'Non';
    extra('Véhicule', [['N° de série (VIN)', d.vin || '—'], ['Véhicule en mouvement', yn(d.activity === 'drive')], ['Carte 2e conducteur', yn(d.card2)]]
      .map(([k, x]) => `<div class="kv"><span>${k}</span><b>${x}</b></div>`).join(''));
  };
  function update() {
    let v = null, e = null;
    try { v = JSON.parse(localStorage.getItem('routia_tachy_view')); e = JSON.parse(localStorage.getItem('routia_natif_etat')); } catch {}
    if (!e || !e.running) return;
    show('vDash');
    $('dashTitle').textContent = e.linked ? 'Connecté' : 'Hors ligne · reconnexion automatique';
    if (v && v.d && Date.now() - v.at < 120000) {
      S.demo = true; renderTimes(v.d); S.demo = false;      // affichage seul : natif.js écrit déjà les données
      $('times').hidden = false; $('consentBox').hidden = true; stamp();
    }
  }
  update();
  setInterval(update, 2000);
})();
