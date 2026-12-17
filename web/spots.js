/* ═══════════════════════════════════════════════════════
   ROUTIA — Emplacements communautaires
   1) Signalés par les chauffeurs ROUTIA (partagés via le serveur Cloudflare)
   2) Bords de route, délaissés et parkings PL recensés dans OpenStreetMap
═══════════════════════════════════════════════════════ */
window.RoutiaSpots = (() => {
  const API = () => ((window.ROUTIA_CONFIG && window.ROUTIA_CONFIG.AI_PROXY_URL) || '').replace(/\/$/, '');

  const TYPES = {
    parking:   { icon:'🅿️', label:'Parking PL',               color:'#00DFFF' },
    bordroute: { icon:'🛣️', label:'Bord de route / délaissé', color:'#FFAA00' },
    aire:      { icon:'🌳', label:'Aire tranquille',          color:'#00E87A' },
    securise:  { icon:'🔒', label:'Parking sécurisé',         color:'#66CCFF' },
    resto:     { icon:'🍽️', label:'Resto routier',            color:'#FF8800' },
    douche:    { icon:'🚿', label:'Douches',                  color:'#AA55FF' },
    eau:       { icon:'💧', label:'Point d\'eau',             color:'#00B0FF' },
    danger:    { icon:'⚠️', label:'Zone à éviter (vols…)',    color:'#FF3355' },
  };

  function dist(a1, o1, a2, o2) {
    const R = 6371, dL = (a2 - a1) * Math.PI / 180, dG = (o2 - o1) * Math.PI / 180;
    const a = Math.sin(dL / 2) ** 2 + Math.cos(a1 * Math.PI / 180) * Math.cos(a2 * Math.PI / 180) * Math.sin(dG / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }
  const ago = t => { const m = Math.round((Date.now() - t) / 60000); return m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m/60)} h` : `il y a ${Math.round(m/1440)} j`; };

  /* ── Signalements des chauffeurs ── */
  async function near(lat, lng, km = 30) {
    if (!API()) return [];
    const r = await fetch(`${API()}/spots?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}&km=${km}`);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Serveur ' + r.status);
    return (d.spots || []).map(s => ({ ...s, src:'routia', name: s.name || TYPES[s.type]?.label || 'Emplacement', t: TYPES[s.type] || TYPES.parking }));
  }
  async function add(spot) {
    const r = await fetch(`${API()}/spots`, { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify(spot) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Serveur ' + r.status);
    return d.spot;
  }
  async function vote(s, up) {
    const k = 'routia_voted_' + s.id;
    try { if (localStorage.getItem(k)) throw new Error('Tu as déjà donné ton avis'); } catch (e) { if (e.message.startsWith('Tu')) throw e; }
    const r = await fetch(`${API()}/spots/vote`, { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ cell:s.cell, id:s.id, up }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Serveur ' + r.status);
    try { localStorage.setItem(k, up ? '1' : '0'); } catch {}
    return d.spot;
  }

  /* ── OpenStreetMap : délaissés, aires, parkings PL (gratuit, mis à jour par la communauté OSM) ── */
  const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
  async function osm(lat, lng, km = 25) {
    const ck = `routia_osm_${lat.toFixed(2)}_${lng.toFixed(2)}_${km}`;
    try { const c = JSON.parse(sessionStorage.getItem(ck)); if (c && Date.now() - c.t < 30 * 60000) return c.d; } catch {}
    const r = Math.round(km * 1000);
    const q = `[out:json][timeout:15];(
      nwr(around:${r},${lat},${lng})[amenity=parking][hgv~"^(yes|designated)$"];
      nwr(around:${r},${lat},${lng})[amenity=parking][parking=layby];
      nwr(around:${r},${lat},${lng})[highway=rest_area];
      nwr(around:${r},${lat},${lng})[highway=services];
    );out center tags 120;`;
    const tryOne = url => new Promise((res, rej) => {
      const ctl = new AbortController(); const to = setTimeout(() => { ctl.abort(); rej(new Error('lent')); }, 14000);
      fetch(url, { method:'POST', body:'data=' + encodeURIComponent(q), headers:{ 'Content-Type':'application/x-www-form-urlencoded' }, signal: ctl.signal })
        .then(x => x.ok ? x.json() : Promise.reject(new Error('OSM ' + x.status))).then(j => { clearTimeout(to); res(j); }).catch(e => { clearTimeout(to); rej(e); });
    });
    let data = null;
    /* 1) via le serveur ROUTIA (rapide, mis en cache) ; 2) sinon directement OpenStreetMap */
    if (API()) {
      try {
        const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 30000);
        const x = await fetch(`${API()}/osm?lat=${lat.toFixed(3)}&lng=${lng.toFixed(3)}&km=${km}`, { signal: ctl.signal });
        clearTimeout(to);
        if (x.ok) data = await x.json();
      } catch {}
    }
    if (!data) for (const u of OVERPASS) { try { data = await tryOne(u); break; } catch {} }
    if (!data) return [];
    const out = (data.elements || []).map(e => {
      const t = e.tags || {}, la = e.lat ?? e.center?.lat, lo = e.lon ?? e.center?.lon;
      if (la == null) return null;
      const type = t.parking === 'layby' ? 'bordroute' : t.highway ? 'aire' : 'parking';
      return {
        id: 'osm' + e.id, src:'osm', type, t: TYPES[type], lat: la, lng: lo,
        name: t.name || (type === 'bordroute' ? 'Délaissé / bord de route' : type === 'aire' ? 'Aire' : 'Parking PL'),
        note: [t.hgv === 'designated' ? 'Réservé PL' : t.hgv === 'yes' ? 'PL acceptés' : '', t.capacity && `${t.capacity} places`, t['capacity:hgv'] && `${t['capacity:hgv']} places PL`, t.fee === 'no' ? 'Gratuit' : t.fee === 'yes' ? 'Payant' : '', t.toilets === 'yes' ? 'WC' : '', t.shower === 'yes' ? 'Douches' : ''].filter(Boolean).join(' · '),
        km: dist(lat, lng, la, lo),
      };
    }).filter(Boolean).sort((a, b) => a.km - b.km);
    try { sessionStorage.setItem(ck, JSON.stringify({ t: Date.now(), d: out })); } catch {}
    return out;
  }

  return { TYPES, near, add, vote, osm, dist, ago, enabled: () => !!API() };
})();
