/* ROUTIA — outils communs aux pages (position, liens, affichage) */
window.R = (() => {
  const store = {
    get(k){ try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v){ try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };

  /* Position : GPS, sinon dernière position connue (< 30 min), sinon ville saisie */
  function position(timeout = 12000){
    return new Promise(res => {
      const fallback = () => {
        const last = store.get('routia_lastpos');
        if (last && Date.now() - last.t < 30 * 60000) return res({ lat:last.lat, lng:last.lng, src:'last' });
        const c = store.get('routia_city');
        res(c ? { lat:c.lat, lng:c.lng, src:'city', name:c.name } : null);
      };
      // v10.4 : on garde la raison de l'échec (refusé, GPS lent, éteint) pour afficher le bon conseil
      const fail = e => { store.set('routia_geo_err', { code: e && e.code != null ? e.code : 2, t: Date.now() }); fallback(); };
      const ok = p => {
        const pos = { lat:p.coords.latitude, lng:p.coords.longitude, acc:p.coords.accuracy, src:'gps' };
        store.set('routia_lastpos', { lat:pos.lat, lng:pos.lng, t:Date.now() });
        store.set('routia_geo_err', null);
        res(pos);
      };
      if (!navigator.geolocation) return fail({ code:'none' });
      navigator.geolocation.getCurrentPosition(ok, e => {
        if (e && e.code === 1) return fail(e);   // refusé : inutile de réessayer
        // v10.4 : GPS lent (bâtiment, cabine) ou indisponible : on réessaie avec la position wifi / antennes
        navigator.geolocation.getCurrentPosition(ok, fail, { timeout:15000, maximumAge:10 * 60000, enableHighAccuracy:false });
      }, { timeout, maximumAge:60000, enableHighAccuracy:true });
    });
  }

  /* v10.4 : message clair quand la position manque, avec la marche à suivre et un bouton Réessayer */
  function geoText(){
    const e = store.get('routia_geo_err') || {};
    if (e.code === 1) return "📍 La localisation est bloquée pour ROUTIA. Sur ton téléphone : Paramètres › Applications › ROUTIA › Autorisations › Position › Autoriser, puis la même chose pour l'appli Chrome (ROUTIA passe par Chrome). Coche aussi « Position exacte ». Ensuite, ferme complètement ROUTIA et rouvre-la.";
    if (e.code === 'none') return '📍 Ce téléphone ne donne pas sa position à ROUTIA.';
    return '📍 Position introuvable : vérifie que la localisation du téléphone est bien activée (menu rapide en haut de l\'écran). Dans un bâtiment, le GPS peut mettre un peu de temps.';
  }
  function geoMsg(what){
    return '<div class="msg">' + esc(geoText()) + (what ? '<br><br>' + esc(what) : '') +
      '<br><button onclick="location.reload()" style="margin-top:10px;background:#FFAA00;color:#000;border:none;border-radius:10px;padding:8px 14px;font-weight:800;font-family:inherit">🔄 Réessayer</button></div>';
  }

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const navUrl = (lat, lng) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
  const wazeUrl = (lat, lng) => `https://waze.com/ul?ll=${lat},${lng}&navigate=yes`;
  const tel = p => p ? `tel:${String(p).replace(/[^\d+]/g, '')}` : '';
  const hhmm = d => { const x = new Date(d); return String(x.getHours()).padStart(2,'0') + ':' + String(x.getMinutes()).padStart(2,'0'); };

  const NO_KEY_MSG = '🔑 Données en direct bientôt disponibles (clé TomTom à configurer).';

  /* Ouvre une page ROUTIA en plein écran depuis un bloc de l'accueil */
  function openInApp(page, title){
    try { if (window.parent && window.parent !== window && window.parent.openPage) return window.parent.openPage(page, title); } catch {}
    location.href = (window.ROUTIA_CONFIG?.PAGES?.[page]) || page + '.html';
  }

  return { store, position, geoMsg, geoText, esc, navUrl, wazeUrl, tel, hhmm, NO_KEY_MSG, openInApp };
})();
