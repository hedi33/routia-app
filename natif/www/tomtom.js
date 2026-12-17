/* ═══════════════════════════════════════════════════════
   ROUTIA — Données TomTom en direct (trafic + lieux poids lourds)
   Clé à mettre dans config.js → TOMTOM_KEY
   Les réponses sont gardées 5 min en mémoire pour économiser le quota gratuit.
═══════════════════════════════════════════════════════ */
window.RoutiaTT = (() => {
  const KEY = () => (window.ROUTIA_CONFIG && window.ROUTIA_CONFIG.TOMTOM_KEY) || '';
  const TTL = 5 * 60 * 1000;

  /* Catégories TomTom utiles aux routiers */
  const CAT = {
    truckParking: { ids:'7369004',        icon:'🅿️', label:'Parking PL',        color:'#00DFFF' },
    truckStop:    { ids:'7358',           icon:'🚛', label:'Relais routier',    color:'#FFAA00' },
    restArea:     { ids:'7395',           icon:'🌳', label:'Aire de repos',     color:'#00E87A' },
    fuel:         { ids:'7311',           icon:'⛽', label:'Station',           color:'#00E87A' },
    truckRepair:  { ids:'7310009',        icon:'🔧', label:'Garage PL',         color:'#FF8800' },
    tyres:        { ids:'7310007',        icon:'🛞', label:'Pneus',             color:'#AA55FF' },
    truckWash:    { ids:'9155003',        icon:'🧽', label:'Lavage PL',         color:'#66CCFF' },
    weigh:        { ids:'7359',           icon:'⚖️', label:'Pesage',            color:'#8A9BBE' },
  };

  function dist(a1, o1, a2, o2) {
    const R = 6371, dL = (a2 - a1) * Math.PI / 180, dG = (o2 - o1) * Math.PI / 180;
    const a = Math.sin(dL / 2) ** 2 + Math.cos(a1 * Math.PI / 180) * Math.cos(a2 * Math.PI / 180) * Math.sin(dG / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }
  const fmtKm = k => k == null ? '' : (k < 1 ? Math.round(k * 1000) + ' m' : k.toFixed(k < 10 ? 1 : 0) + ' km');

  async function cached(url) {
    const ck = 'routia_tt_' + url.replace(/key=[^&]+/, '').slice(-180);
    try { const c = JSON.parse(sessionStorage.getItem(ck)); if (c && Date.now() - c.t < TTL) return c.d; } catch {}
    let r = await fetch(url);
    if (r.status === 429) { await new Promise(ok => setTimeout(ok, 1200 + Math.random() * 800)); r = await fetch(url); }
    if (r.status === 403 || r.status === 401) throw new Error('Clé TomTom refusée');
    if (r.status === 429) throw new Error('Quota TomTom atteint');
    if (!r.ok) throw new Error('TomTom ' + r.status);
    const d = await r.json();
    try { sessionStorage.setItem(ck, JSON.stringify({ t: Date.now(), d })); } catch {}
    return d;
  }

  function norm(x, lat, lng, cat) {
    const p = x.position || {};
    return {
      id: x.id, name: x.poi?.name || x.address?.freeformAddress || 'Lieu',
      brand: (x.poi?.brands || []).map(b => b.name).join(', '),
      phone: x.poi?.phone || '', url: x.poi?.url || '',
      address: [x.address?.streetNumber, x.address?.streetName].filter(Boolean).join(' ') || x.address?.freeformAddress || '',
      city: x.address?.municipality || '',
      lat: p.lat, lng: p.lon, km: dist(lat, lng, p.lat, p.lon), cat,
      categories: (x.poi?.categories || []).join(', '),
    };
  }

  /* Lieux d'une catégorie autour d'un point, triés du plus proche au plus loin */
  async function nearby(catKey, lat, lng, radiusKm = 30, limit = 10) {
    if (!KEY()) throw new Error('NO_KEY');
    const url = `https://api.tomtom.com/search/2/categorySearch/.json?key=${KEY()}&categorySet=${CAT[catKey].ids}`
      + `&lat=${lat.toFixed(4)}&lon=${lng.toFixed(4)}&radius=${radiusKm * 1000}&limit=${limit}&language=fr-FR&countrySet=FR,BE,ES,IT,DE,LU,CH`;
    const d = await cached(url);
    return (d.results || []).map(x => norm(x, lat, lng, catKey)).sort((a, b) => a.km - b.km);
  }

  /* Recherche texte (ex. « AS 24 », « dépannage poids lourds ») */
  async function search(q, lat, lng, radiusKm = 50, limit = 10, catKey = null) {
    if (!KEY()) throw new Error('NO_KEY');
    const url = `https://api.tomtom.com/search/2/search/${encodeURIComponent(q)}.json?key=${KEY()}&idxSet=POI`
      + `&lat=${lat.toFixed(4)}&lon=${lng.toFixed(4)}&radius=${radiusKm * 1000}&limit=${limit}&language=fr-FR`
      + (catKey ? `&categorySet=${CAT[catKey].ids}` : '');
    const d = await cached(url);
    return (d.results || []).map(x => norm(x, lat, lng, catKey)).sort((a, b) => a.km - b.km);
  }

  /* Stations AS 24 (réseau poids lourds) */
  async function as24(lat, lng, radiusKm = 80) {
    const list = await search('AS 24', lat, lng, radiusKm, 15, 'fuel');
    return list.filter(s => /as ?24/i.test(s.name + ' ' + s.brand));
  }

  /* Incidents trafic en direct, triés du plus proche au plus loin */
  const INC = {
    1:{icon:'🚨',label:'Accident',type:'danger'}, 2:{icon:'🌫️',label:'Brouillard',type:'warn'}, 3:{icon:'⚠️',label:'Danger',type:'danger'},
    4:{icon:'🌧️',label:'Pluie',type:'info'}, 5:{icon:'🧊',label:'Verglas',type:'danger'}, 6:{icon:'🔴',label:'Bouchon',type:'warn'},
    7:{icon:'🚧',label:'Voie fermée',type:'warn'}, 8:{icon:'⛔',label:'Route fermée',type:'danger'}, 9:{icon:'🔨',label:'Travaux',type:'info'},
    10:{icon:'💨',label:'Vent fort',type:'warn'}, 11:{icon:'🌊',label:'Inondation',type:'danger'}, 14:{icon:'🚗',label:'Véhicule en panne',type:'warn'},
  };
  async function incidents(lat, lng, radiusKm = 40) {
    if (!KEY()) throw new Error('NO_KEY');
    radiusKm = Math.min(radiusKm, 48);   // TomTom : zone max 10 000 km²
    const dLat = radiusKm / 111, dLng = radiusKm / (111 * Math.cos(lat * Math.PI / 180));
    const bbox = [lng - dLng, lat - dLat, lng + dLng, lat + dLat].map(v => v.toFixed(4)).join(',');
    const fields = '{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description},from,to,roadNumbers,delay,length,startTime,endTime,lastReportTime}}}';
    const url = `https://api.tomtom.com/traffic/services/5/incidentDetails?key=${KEY()}&bbox=${bbox}&language=fr-FR`
      + `&timeValidityFilter=present&fields=${encodeURIComponent(fields)}`;
    const r = await fetch(url);   // pas de cache : toujours en direct
    if (r.status === 403 || r.status === 401) throw new Error('Clé TomTom refusée');
    if (!r.ok) throw new Error('TomTom ' + r.status);
    const d = await r.json();
    return (d.incidents || []).map(i => {
      const P = i.properties || {}, g = i.geometry || {};
      const pts = g.type === 'Point' ? [g.coordinates] : (g.coordinates || []);
      let km = Infinity, near = null;
      pts.forEach(c => { const k = dist(lat, lng, c[1], c[0]); if (k < km) { km = k; near = c; } });
      const C = INC[P.iconCategory] || { icon:'⚠️', label:'Incident', type:'info' };
      return {
        id: P.id, ...C, km, lat: near && near[1], lng: near && near[0],
        road: (P.roadNumbers || []).join(' / '),
        motorway: (P.roadNumbers || []).some(r => /^A\d/.test(r)),
        desc: (P.events || []).map(e => e.description).filter(Boolean).join(' · ') || C.label,
        from: P.from || '', to: P.to || '',
        delayMin: P.delay ? Math.round(P.delay / 60) : 0,
        lengthKm: P.length ? P.length / 1000 : 0,
        magnitude: P.magnitudeOfDelay || 0,
        updated: P.lastReportTime || P.startTime || null,
      };
    }).filter(i => i.km <= radiusKm).sort((a, b) => a.km - b.km);
  }

  return { CAT, nearby, search, as24, incidents, dist, fmtKm, hasKey: () => !!KEY() };
})();
