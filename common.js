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
      if (!navigator.geolocation) return fallback();
      navigator.geolocation.getCurrentPosition(p => {
        const pos = { lat:p.coords.latitude, lng:p.coords.longitude, acc:p.coords.accuracy, src:'gps' };
        store.set('routia_lastpos', { lat:pos.lat, lng:pos.lng, t:Date.now() });
        res(pos);
      }, fallback, { timeout, maximumAge:60000, enableHighAccuracy:true });
    });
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

  return { store, position, esc, navUrl, wazeUrl, tel, hhmm, NO_KEY_MSG, openInApp };
})();
