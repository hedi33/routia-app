/* ROUTIA — Prix carburants officiels en direct (data.economie.gouv.fr, gratuit, sans clé).
   Champs : gazole_prix, sp95_prix, e10_prix, sp98_prix, gplc_prix, e85_prix, geom, ville, adresse, services_service */
window.RoutiaFuel = (() => {
  const API = 'https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/records';
  const SELECT = 'id,ville,adresse,cp,geom,gazole_prix,gazole_maj,e10_prix,sp95_prix,sp98_prix,gplc_prix,services_service,horaires_automate_24_24';

  function dist(a1, o1, a2, o2) {
    const R = 6371, dL = (a2 - a1) * Math.PI / 180, dG = (o2 - o1) * Math.PI / 180;
    const a = Math.sin(dL / 2) ** 2 + Math.cos(a1 * Math.PI / 180) * Math.cos(a2 * Math.PI / 180) * Math.sin(dG / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }
  const fmtKm = k => k == null ? '' : (k < 1 ? Math.round(k * 1000) + ' m' : k.toFixed(k < 10 ? 1 : 0) + ' km');
  const pt = (lat, lng) => `geom'POINT(${lng} ${lat})'`;

  function norm(s, field, lat, lng) {
    return {
      id: s.id, prix: s[field + '_prix'], maj: s[field + '_maj'],
      ville: s.ville || '', adresse: s.adresse || '',
      lat: s.geom?.lat, lng: s.geom?.lon,
      km: (lat != null && s.geom) ? dist(lat, lng, s.geom.lat, s.geom.lon) : null,
      pl: (s.services_service || []).some(x => /poids lourds/i.test(x)),
      h24: s.horaires_automate_24_24 === 'Oui',
      prices: { gazole: s.gazole_prix, e10: s.e10_prix, sp95: s.sp95_prix, sp98: s.sp98_prix, gplc: s.gplc_prix },
    };
  }

  async function query(where, order, limit) {
    const url = `${API}?select=${encodeURIComponent(SELECT)}&where=${encodeURIComponent(where)}`
      + (order ? `&order_by=${encodeURIComponent(order)}` : '') + `&limit=${limit}`;
    const r = await fetch(url);
    if (!r.ok) throw new Error('API prix ' + r.status);
    return (await r.json()).results || [];
  }

  /* Les moins chères dans un rayon (ou en France si pas de position) */
  async function cheapest(field, lat, lng, km = 20, limit = 5) {
    const where = lat != null ? `within_distance(geom, ${pt(lat, lng)}, ${km}km) AND ${field}_prix IS NOT NULL` : `${field}_prix IS NOT NULL`;
    return (await query(where, `${field}_prix ASC`, limit)).map(s => norm(s, field, lat, lng));
  }

  /* Les plus proches, quel que soit le prix */
  async function nearest(field, lat, lng, km = 25, limit = 6, plOnly = false) {
    const where = `within_distance(geom, ${pt(lat, lng)}, ${km}km) AND ${field}_prix IS NOT NULL`
      + (plOnly ? ` AND services_service="Piste poids lourds"` : '');
    return (await query(where, `distance(geom, ${pt(lat, lng)})`, limit)).map(s => norm(s, field, lat, lng));
  }

  /* Prix d'une station repérée ailleurs (ex. AS 24 trouvée par TomTom) : station officielle à moins de 250 m */
  async function priceAt(lat, lng) {
    const r = await query(`within_distance(geom, ${pt(lat, lng)}, 0.25km)`, `distance(geom, ${pt(lat, lng)})`, 1);
    return r[0] ? norm(r[0], 'gazole', lat, lng) : null;
  }

  return { cheapest, nearest, priceAt, dist, fmtKm };
})();
