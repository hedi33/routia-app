/* ═══════════════════════════════════════════════════════
   ROUTIA — Serveur (Cloudflare Worker, offre gratuite)
   1) Proxy IA : garde la clé Anthropic côté serveur.
   2) Emplacements signalés par les chauffeurs (partagés entre tous).
   3) v9.0 : lecture de bulletin de paie / récap d'heures en photo (/paie), rien n'est gardé.
   4) v10 : comptes chauffeurs (inscription, connexion, profil, sauvegarde de l'historique du chrono).
      Le mot de passe est transformé dans l'appli (PBKDF2) avant l'envoi : le serveur ne le voit jamais.

   Réglages Cloudflare (Settings) :
     Variables  : ANTHROPIC_API_KEY (Secret) — ALLOWED_ORIGIN (Text, optionnel) — MODEL (optionnel)
     Bindings   : KV namespace, nom de variable « SPOTS » (pour les signalements)
                  D1 database, nom de variable « DB » (comptes, sessions)
     Option     : LAUNCHED = 1 une fois l'appli publique et les abonnements lancés (les comptes créés
                  avant n'ont pas ce drapeau : ils gardent la gratuité à vie promise aux testeurs)
═══════════════════════════════════════════════════════ */

const MAX_MESSAGES = 12;
const MAX_CHARS    = 4000;
const MAX_TOKENS   = 1400;
const RATE_LIMIT   = 20;     // questions IA par minute et par IP
const SPOT_LIMIT   = 15;     // signalements / votes par heure et par IP
const hits = new Map();

const DEFAULT_ORIGINS = [
  'https://heartfelt-cannoli-44b391.netlify.app',
  'https://routia-app.netlify.app',
];

/* Types d'emplacements que les chauffeurs peuvent signaler */
const SPOT_TYPES = ['parking', 'bordroute', 'aire', 'resto', 'douche', 'eau', 'securise', 'danger'];

function allowedList(env) {
  const extra = String(env.ALLOWED_ORIGIN || '').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);
  return [...DEFAULT_ORIGINS, ...extra];
}
function cors(origin, list) {
  return {
    ...(list.includes(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}
function json(body, status, headers) {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } });
}
function limited(key, max, windowMs) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter(t => now - t < windowMs);
  list.push(now); hits.set(key, list);
  return list.length > max;
}
const clean = (s, n) => String(s || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);

/* ── Emplacements : rangés par cases de 0,5° (≈ 50 km) dans KV ── */
const cellOf = (lat, lng) => `cell:${Math.floor(lat * 2)}:${Math.floor(lng * 2)}`;
function dist(a1, o1, a2, o2) {
  const R = 6371, dL = (a2 - a1) * Math.PI / 180, dG = (o2 - o1) * Math.PI / 180;
  const a = Math.sin(dL / 2) ** 2 + Math.cos(a1 * Math.PI / 180) * Math.cos(a2 * Math.PI / 180) * Math.sin(dG / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
async function readCell(env, key) { try { return (await env.SPOTS.get(key, 'json')) || []; } catch { return []; } }

async function spotsGet(url, env, headers) {
  const lat = parseFloat(url.searchParams.get('lat')), lng = parseFloat(url.searchParams.get('lng'));
  const km = Math.min(parseFloat(url.searchParams.get('km')) || 30, 80);
  if (!isFinite(lat) || !isFinite(lng)) return json({ error: 'Position manquante' }, 400, headers);
  const keys = new Set();
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) keys.add(cellOf(lat + dy * 0.5, lng + dx * 0.5));
  const cells = await Promise.all([...keys].map(k => readCell(env, k)));
  const spots = cells.flat()
    .map(s => ({ ...s, km: dist(lat, lng, s.lat, s.lng) }))
    .filter(s => s.km <= km && !(s.down >= 3 && s.down > s.up))
    .sort((a, b) => a.km - b.km).slice(0, 80);
  return json({ spots }, 200, { ...headers, 'Cache-Control': 'no-store' });
}

async function spotsAdd(request, env, headers, ip) {
  if (limited('spot:' + ip, SPOT_LIMIT, 3600000)) return json({ error: 'Trop de signalements, réessaie plus tard' }, 429, headers);
  let b; try { b = await request.json(); } catch { return json({ error: 'Requête invalide' }, 400, headers); }
  const lat = +b.lat, lng = +b.lng;
  if (!isFinite(lat) || !isFinite(lng) || lat < 34 || lat > 72 || lng < -25 || lng > 45) return json({ error: 'Position hors Europe' }, 400, headers);
  if (!SPOT_TYPES.includes(b.type)) return json({ error: 'Type inconnu' }, 400, headers);
  const key = cellOf(lat, lng), list = await readCell(env, key);
  if (list.some(s => s.type === b.type && dist(lat, lng, s.lat, s.lng) < 0.08)) return json({ error: 'Déjà signalé à cet endroit' }, 409, headers);
  const spot = {
    id: crypto.randomUUID().slice(0, 12), cell: key, type: b.type,
    lat: +lat.toFixed(5), lng: +lng.toFixed(5),
    name: clean(b.name, 60), note: clean(b.note, 240),
    places: Math.max(0, Math.min(200, parseInt(b.places) || 0)),
    by: clean(b.by, 24), at: Date.now(), up: 1, down: 0, seen: Date.now(),
  };
  list.push(spot);
  await env.SPOTS.put(key, JSON.stringify(list.slice(-500)));
  return json({ spot }, 201, headers);
}

async function spotsVote(request, env, headers, ip) {
  if (limited('spot:' + ip, SPOT_LIMIT, 3600000)) return json({ error: 'Trop de votes, réessaie plus tard' }, 429, headers);
  let b; try { b = await request.json(); } catch { return json({ error: 'Requête invalide' }, 400, headers); }
  if (!/^cell:-?\d+:-?\d+$/.test(b.cell || '')) return json({ error: 'Case invalide' }, 400, headers);
  const list = await readCell(env, b.cell), s = list.find(x => x.id === b.id);
  if (!s) return json({ error: 'Emplacement introuvable' }, 404, headers);
  if (b.up) { s.up++; s.seen = Date.now(); } else s.down++;
  await env.SPOTS.put(b.cell, JSON.stringify(list.filter(x => !(x.down >= 3 && x.down > x.up))));
  return json({ spot: s }, 200, headers);
}

/* ── OpenStreetMap (délaissés, aires, parkings PL) via le serveur, avec cache 6 h ── */
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
async function osm(url, headers, ctx) {
  const lat = parseFloat(url.searchParams.get('lat')), lng = parseFloat(url.searchParams.get('lng'));
  const km = Math.min(parseFloat(url.searchParams.get('km')) || 25, 40);
  if (!isFinite(lat) || !isFinite(lng)) return json({ error: 'Position manquante' }, 400, headers);
  /* arrondi à ~5 km pour partager le cache entre chauffeurs proches */
  const la = Math.round(lat * 20) / 20, lo = Math.round(lng * 20) / 20;
  const cacheKey = new Request(`https://cache.routia/osm/${la}/${lo}/${km}`);
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit) return new Response(hit.body, { status: 200, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8', 'X-Cache': 'HIT' } });
  const r = Math.round(km * 1000);
  const q = `[out:json][timeout:25];(nwr(around:${r},${la},${lo})[amenity=parking][hgv~"^(yes|designated)$"];nwr(around:${r},${la},${lo})[amenity=parking][parking=layby];nwr(around:${r},${la},${lo})[highway=rest_area];nwr(around:${r},${la},${lo})[highway=services];);out center tags 150;`;
  let data = null, lastErr = '';
  /* Les 3 serveurs en parallèle : le premier qui répond gagne (8 s max) */
  try {
    data = await Promise.any(OVERPASS.map(ep =>
      fetch(ep, { method: 'POST', body: 'data=' + encodeURIComponent(q), signal: AbortSignal.timeout(8000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'ROUTIA/1.0 (app chauffeurs routiers)' } })
        .then(res => res.ok ? res.json() : Promise.reject(new Error('OSM ' + res.status)))));
  } catch (e) { lastErr = (e.errors || []).map(String).join(' / ') || String(e); }
  if (!data) {
    /* Échec : on garde une réponse vide 15 min pour ne pas refaire attendre les chauffeurs */
    const empty = JSON.stringify({ elements: [], unavailable: true });
    ctx.waitUntil(cache.put(cacheKey, new Response(empty, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=900' } })));
    return new Response(empty, { status: 200, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8', 'X-Cache': 'MISS', 'X-OSM-Error': lastErr.replace(/[^\x20-\x7E]/g, '').slice(0, 200) } });
  }
  const elements = (data.elements || []).map(e => ({ id: e.id, lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon, tags: e.tags || {} })).filter(e => e.lat != null);
  const body = JSON.stringify({ elements });
  ctx.waitUntil(cache.put(cacheKey, new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=21600' } })));
  return new Response(body, { status: 200, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8', 'X-Cache': 'MISS' } });
}

/* ── Quota journalier par compte (les comptes « testeur / gratuit à vie » n'ont aucune limite) ── */
const AI_DAILY = 80, PAIE_DAILY = 15;
async function overQuota(request, env, kind, max) {
  if (!env.DB) return false;
  try {
    const ses = await sessionOf(request, env); if (!ses) return false;
    const u = await getUser(env, ses.email); if (!u || u.founder) return false;
    const day = new Date().toISOString().slice(0, 10);
    await env.DB.prepare('INSERT INTO usage (email, day, kind, n) VALUES (?, ?, ?, 1) ON CONFLICT(email, day, kind) DO UPDATE SET n = n + 1').bind(ses.email, day, kind).run();
    const row = await env.DB.prepare('SELECT n FROM usage WHERE email = ? AND day = ? AND kind = ?').bind(ses.email, day, kind).first();
    if (Math.random() < 0.02) await env.DB.prepare('DELETE FROM usage WHERE day < ?').bind(new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10)).run();
    return !!row && row.n > max;
  } catch { return false; }
}

/* ── Proxy IA ── */
async function ai(request, env, headers, ip) {
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'Clé API non configurée' }, 500, headers);
  if (limited('ai:' + ip, RATE_LIMIT, 60000)) return json({ error: 'Trop de questions, patiente une minute' }, 429, headers);
  if (await overQuota(request, env, 'ai', AI_DAILY)) return json({ error: 'Tu as atteint la limite de questions IA pour aujourd\'hui. Elle se renouvelle demain.' }, 429, headers);
  let body; try { body = await request.json(); } catch { return json({ error: 'Requête invalide' }, 400, headers); }
  const system = String(body.system || '').slice(0, 16000);
  /* v10.31 : la partie fixe du message système (début) est mise en cache chez Anthropic ; le contexte du chauffeur (fin) change à chaque question */
  const sl = Number.isInteger(body.sys_static_len) ? Math.max(0, Math.min(body.sys_static_len, system.length)) : 0;
  const sysBlocks = sl >= 1500
    ? [{ type: 'text', text: system.slice(0, sl), cache_control: { type: 'ephemeral' } }, ...(system.length > sl ? [{ type: 'text', text: system.slice(sl) }] : [])]
    : system;
  const messages = (Array.isArray(body.messages) ? body.messages : []).slice(-MAX_MESSAGES)
    .filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map(m => ({ role: m.role, content: m.content.slice(0, MAX_CHARS) }));
  if (!messages.length || messages[messages.length - 1].role !== 'user') return json({ error: 'Aucune question reçue' }, 400, headers);
  const payload = { model: env.MODEL || 'claude-sonnet-5-5', max_tokens: MAX_TOKENS, system: sysBlocks, messages };
  const hdr = { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' };

  /* Réponse en continu (flux SSE) : l'appli affiche le texte au fur et à mesure */
  if (body.stream === true) {
    const up = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: hdr, body: JSON.stringify({ ...payload, stream: true }) });
    if (!up.ok || !up.body) {
      const d = await up.json().catch(() => ({}));
      return json({ error: d?.error?.message || `Erreur ${up.status}` }, up.status === 429 ? 429 : 502, headers);
    }
    const enc = new TextEncoder(), dec = new TextDecoder();
    const { readable, writable } = new TransformStream();
    const wr = writable.getWriter();
    (async () => {
      let buf = '';
      try {
        const rd = up.body.getReader();
        for (;;) {
          const { value, done } = await rd.read(); if (done) break;
          buf += dec.decode(value, { stream: true });
          let i; while ((i = buf.indexOf('\n\n')) >= 0) {
            const ev = buf.slice(0, i); buf = buf.slice(i + 2);
            for (const ln of ev.split('\n')) {
              if (!ln.startsWith('data:')) continue;
              try {
                const j = JSON.parse(ln.slice(5).trim());
                if (j.type === 'content_block_delta' && j.delta && j.delta.type === 'text_delta' && j.delta.text) await wr.write(enc.encode('data: ' + JSON.stringify({ t: j.delta.text }) + '\n\n'));
                else if (j.type === 'error') await wr.write(enc.encode('data: ' + JSON.stringify({ error: (j.error && j.error.message) || 'Erreur' }) + '\n\n'));
              } catch {}
            }
          }
        }
        await wr.write(enc.encode('data: [DONE]\n\n'));
      } catch { try { await wr.write(enc.encode('data: ' + JSON.stringify({ error: 'Flux interrompu' }) + '\n\n')); } catch {} }
      try { await wr.close(); } catch {}
    })();
    return new Response(readable, { status: 200, headers: { ...headers, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' } });
  }

  const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: hdr, body: JSON.stringify(payload) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) return json({ error: data?.error?.message || `Erreur ${r.status}` }, r.status === 429 ? 429 : 502, headers);
  const text = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
  return json({ text }, 200, headers);
}


/* ── v9.0 : lecture d'un bulletin de paie / récap d'heures en photo ──
   La photo est envoyée à Claude, les chiffres sont renvoyés à l'appli, rien n'est gardé.
   Le n° de Sécurité sociale, le nom, l'adresse et l'IBAN ne sont jamais relevés. */
const PAIE_LIMIT = 12;              // lectures par heure et par IP
const PAIE_MAX_B64 = 3_000_000;     // ≈ 2,2 Mo par photo
const PAIE_PROMPT = `Tu lis des photos de documents de paie d'un conducteur routier français (convention collective des transports routiers, IDCC 16).
Chaque photo est soit un BULLETIN DE PAIE, soit un RÉCAPITULATIF D'HEURES (relevé mensuel ou hebdomadaire du temps de service fourni par l'employeur).

Réponds UNIQUEMENT avec un objet JSON valide, sans texte autour, de cette forme :
{
  "bulletin": null ou {
    "mois": "AAAA-MM" (période de paie),
    "coefficient": "150M" | "138M" | "128M" | "120M" | ... ou null,
    "statut": "ld" (grand routier / longue distance) | "cd" (courte distance) | "msg" (messagerie) | null,
    "date_entree": "AAAA-MM-JJ" ou null,
    "heures_contrat": nombre d'heures mensuelles prévues (ex. 186.33) ou null,
    "taux_horaire": taux horaire brut de base en euros ou null,
    "heures_base": heures payées au taux normal ou null,
    "heures_25": total des heures majorées à 25 % (additionne heures d'équivalence 25 % ET heures supplémentaires 25 %),
    "heures_50": total des heures majorées à 50 %,
    "repas": nombre d'indemnités de repas ou null,
    "casse_croute": nombre d'indemnités casse-croûte ou null,
    "decouches": nombre de découchés / grands déplacements ou null,
    "brut": salaire brut total ou null,
    "net": net à payer avant impôt ou null
  },
  "recap": null ou {
    "mois": "AAAA-MM",
    "temps_service": total du temps de service du mois en heures ou null,
    "conduite": heures ou null, "travail": heures ou null, "dispo": heures ou null,
    "semaines": [ { "debut": "AAAA-MM-JJ" (lundi), "heures": temps de service de la semaine } ] ou []
  },
  "lisible": true ou false,
  "remarque": "une phrase courte (20 mots max) en français s'il manque quelque chose ou si la photo est floue, sinon chaîne vide"
}

Règles :
- Nombres avec un point décimal. Convertis les heures en décimal : 186h20 → 186.33, 8:30 → 8.5.
- Si une valeur n'apparaît pas clairement, mets null : n'invente jamais.
- Ne recopie JAMAIS le numéro de sécurité sociale, le nom, l'adresse, l'IBAN ni aucune donnée personnelle.`;

async function paie(request, env, headers, ip) {
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'Clé API non configurée' }, 500, headers);
  if (limited('paie:' + ip, PAIE_LIMIT, 3600000)) return json({ error: 'Trop de photos envoyées, réessaie dans une heure' }, 429, headers);
  if (await overQuota(request, env, 'paie', PAIE_DAILY)) return json({ error: 'Limite de lectures de paie atteinte pour aujourd\'hui, réessaie demain.' }, 429, headers);
  let b; try { b = await request.json(); } catch { return json({ error: 'Requête invalide' }, 400, headers); }
  const imgs = (Array.isArray(b.images) ? b.images : []).slice(0, 2)
    .filter(i => i && typeof i.data === 'string' && i.data.length < PAIE_MAX_B64 && /^image\/(jpeg|png|webp)$/.test(i.type || ''));
  if (!imgs.length) return json({ error: 'Photo manquante ou trop lourde' }, 400, headers);
  const content = [];
  imgs.forEach((i, n) => {
    content.push({ type: 'text', text: 'Photo ' + (n + 1) + (i.kind === 'recap' ? " (le chauffeur dit que c'est un récapitulatif d'heures)" : i.kind === 'bulletin' ? " (le chauffeur dit que c'est un bulletin de paie)" : '') });
    content.push({ type: 'image', source: { type: 'base64', media_type: i.type, data: i.data } });
  });
  content.push({ type: 'text', text: 'Renvoie le JSON demandé.' });
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: env.MODEL || 'claude-sonnet-5-5', max_tokens: 1500, system: PAIE_PROMPT, messages: [{ role: 'user', content }] }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) return json({ error: data?.error?.message || `Erreur ${r.status}` }, r.status === 429 ? 429 : 502, headers);
  const text = (data.content || []).filter(x => x.type === 'text').map(x => x.text).join('').trim();
  let out;
  try { out = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); }
  catch { return json({ error: "La photo n'a pas pu être lue, réessaie avec une photo plus nette" }, 422, headers); }
  /* Ceinture et bretelles : on ne renvoie que les champs prévus, en nombres ou textes courts */
  const N = v => (typeof v === 'number' && isFinite(v)) ? Math.round(v * 100) / 100 : (typeof v === 'string' && isFinite(parseFloat(v.replace(',', '.'))) ? Math.round(parseFloat(v.replace(',', '.')) * 100) / 100 : null);
  const N4 = v => { const x = typeof v === 'number' ? v : parseFloat(String(v || '').replace(',', '.')); return isFinite(x) ? Math.round(x * 10000) / 10000 : null; };
  const S = (v, re) => (typeof v === 'string' && re.test(v)) ? v : null;
  const bu = out.bulletin, rc = out.recap;
  const res = {
    bulletin: bu ? {
      mois: S(bu.mois, /^\d{4}-\d{2}$/), coefficient: S(bu.coefficient, /^\d{3}\s?[MV]$/i), statut: S(bu.statut, /^(ld|cd|msg)$/),
      date_entree: S(bu.date_entree, /^\d{4}-\d{2}-\d{2}$/), heures_contrat: N(bu.heures_contrat), taux_horaire: N4(bu.taux_horaire),
      heures_base: N(bu.heures_base), heures_25: N(bu.heures_25), heures_50: N(bu.heures_50),
      repas: N(bu.repas), casse_croute: N(bu.casse_croute), decouches: N(bu.decouches), brut: N(bu.brut), net: N(bu.net),
    } : null,
    recap: rc ? {
      mois: S(rc.mois, /^\d{4}-\d{2}$/), temps_service: N(rc.temps_service), conduite: N(rc.conduite), travail: N(rc.travail), dispo: N(rc.dispo),
      semaines: (Array.isArray(rc.semaines) ? rc.semaines : []).slice(0, 6).map(w => ({ debut: S(w && w.debut, /^\d{4}-\d{2}-\d{2}$/), heures: N(w && w.heures) })).filter(w => w.debut && w.heures != null),
    } : null,
    lisible: out.lisible !== false,
    remarque: typeof out.remarque === 'string' ? out.remarque.replace(/\d{13,15}/g, '').slice(0, 240) : '',
  };
  return json(res, 200, { ...headers, 'Cache-Control': 'no-store' });
}

/* ── v10 : comptes chauffeurs ──
   Le mot de passe est dérivé dans l'appli (PBKDF2, 150 000 tours) : le serveur reçoit 64 caractères hexa,
   y ajoute un sel aléatoire et ne garde que l'empreinte SHA-256. Sessions : jeton aléatoire, seule son empreinte est gardée. */
const SESSION_DAYS = 90, MAX_SESSIONS = 8, MAX_FAILS = 8, LOCK_MS = 15 * 60000, SYNC_MAX = 60000;
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha256 = async s => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const rnd = n => hex(crypto.getRandomValues(new Uint8Array(n)));
function safeEq(a, b) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
const okEmail = e => typeof e === 'string' && e.length <= 254 && /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(e);
const okKey = p => typeof p === 'string' && /^[0-9a-f]{64}$/.test(p);
const pubUser = u => ({ email: u.email, name: u.name, spec: u.spec, region: u.region, founder: !!u.founder, created: u.created });
const DAY = /^\d{4}-\d{2}-\d{2}$/;

async function newSession(env, email) {
  const t = rnd(32), now = Date.now();
  await env.DB.prepare('DELETE FROM sessions WHERE exp < ?').bind(now).run();
  await env.DB.prepare('DELETE FROM sessions WHERE email = ? AND th NOT IN (SELECT th FROM sessions WHERE email = ? ORDER BY exp DESC LIMIT ?)').bind(email, email, MAX_SESSIONS - 1).run();
  await env.DB.prepare('INSERT INTO sessions (th, email, exp) VALUES (?, ?, ?)').bind(await sha256(t), email, now + SESSION_DAYS * 86400000).run();
  return t;
}
async function sessionOf(request, env) {
  const m = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('Authorization') || '');
  if (!m) return null;
  const row = await env.DB.prepare('SELECT email, exp FROM sessions WHERE th = ?').bind(await sha256(m[1])).first();
  return row && row.exp > Date.now() ? { email: row.email, th: await sha256(m[1]) } : null;
}
const getUser = (env, email) => env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();

/* Historique du chrono : { mon: { 'AAAA-MM-JJ': { d, w, a, x? } } } — on garde le jour le plus rempli */
function cleanSync(raw) {
  const out = { mon: {} };
  const mon = raw && typeof raw === 'object' && raw.mon && typeof raw.mon === 'object' ? raw.mon : {};
  const lim = new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10);
  Object.keys(mon).slice(0, 460).forEach(k => {
    const v = mon[k]; if (!DAY.test(k) || k < lim || !v || typeof v !== 'object') return;
    const n = x => { x = Math.round(+x); return isFinite(x) && x >= 0 && x <= 86400 ? x : 0; };
    const o = { d: n(v.d), w: n(v.w), a: n(v.a) }; if (n(v.x)) o.x = n(v.x);
    out.mon[k] = o;
  });
  return out;
}
const dayTotal = v => (v.d || 0) + (v.w || 0) + (v.a || 0) + (v.x || 0);
function mergeSync(a, b) {
  const out = { mon: { ...a.mon } };
  Object.keys(b.mon).forEach(k => { if (!out.mon[k] || dayTotal(b.mon[k]) > dayTotal(out.mon[k])) out.mon[k] = b.mon[k]; });
  return out;
}
const readSync = u => { try { return cleanSync(JSON.parse(u.sync || '{}')); } catch { return { mon: {} }; } };

async function checkPw(env, user, key) {
  return safeEq(await sha256(key + ':' + user.salt), user.pwh);
}

async function accounts(request, env, headers, ip, url) {
  if (!env.DB) return json({ error: 'Comptes non activés (base « DB » manquante)' }, 503, headers);
  const path = url.pathname;
  const body = async () => { try { return await request.json(); } catch { return null; } };
  const bad = (m, c = 400) => json({ error: m }, c, headers);

  if (path === '/auth/signup' && request.method === 'POST') {
    if (limited('signup:' + ip, 10, 3600000)) return bad('Trop de créations de compte, réessaie plus tard', 429);
    const b = await body(); if (!b) return bad('Requête invalide');
    const email = String(b.email || '').trim().toLowerCase(), name = clean(b.name, 40);
    if (!okEmail(email)) return bad('Adresse email invalide');
    if (!name) return bad('Indique ton prénom');
    if (!okKey(b.pw)) return bad('Mot de passe invalide');
    if (await getUser(env, email)) return bad('Un compte existe déjà avec cet email. Connecte-toi.', 409);
    const salt = rnd(16), now = Date.now(), sync = cleanSync(b.sync);
    await env.DB.prepare('INSERT INTO users (email, name, spec, region, salt, pwh, founder, created, sync, sync_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(email, name, clean(b.spec, 120), clean(b.region, 60), salt, await sha256(b.pw + ':' + salt), env.LAUNCHED === '1' ? 0 : 1, now, JSON.stringify(sync), now).run();
    const user = await getUser(env, email);
    return json({ token: await newSession(env, email), user: pubUser(user), sync }, 201, { ...headers, 'Cache-Control': 'no-store' });
  }

  if (path === '/auth/login' && request.method === 'POST') {
    if (limited('login:' + ip, 40, 600000)) return bad('Trop d\'essais, réessaie dans quelques minutes', 429);
    const b = await body(); if (!b) return bad('Requête invalide');
    const email = String(b.email || '').trim().toLowerCase();
    if (!okEmail(email) || !okKey(b.pw)) return bad('Email ou mot de passe incorrect', 401);
    const user = await getUser(env, email);
    if (!user) { await sha256(b.pw + ':x'); return bad('Email ou mot de passe incorrect', 401); }
    if (user.locked_until > Date.now()) return bad('Trop d\'essais. Réessaie dans 15 minutes.', 429);
    if (!(await checkPw(env, user, b.pw))) {
      const fails = (user.fails || 0) + 1;
      await env.DB.prepare('UPDATE users SET fails = ?, locked_until = ? WHERE email = ?').bind(fails >= MAX_FAILS ? 0 : fails, fails >= MAX_FAILS ? Date.now() + LOCK_MS : 0, email).run();
      return bad('Email ou mot de passe incorrect', 401);
    }
    await env.DB.prepare('UPDATE users SET fails = 0, locked_until = 0 WHERE email = ?').bind(email).run();
    return json({ token: await newSession(env, email), user: pubUser(user), sync: readSync(user) }, 200, { ...headers, 'Cache-Control': 'no-store' });
  }

  /* ── Mot de passe oublié : code à 8 caractères (30 min, 5 essais), e-mail via Brevo (BREVO_KEY, MAIL_FROM) ou Resend ── */
  if (path === '/auth/forgot' && request.method === 'POST') {
    if (limited('forgot:' + ip, 10, 3600000)) return bad('Trop de demandes, réessaie plus tard', 429);
    const b = await body(); if (!b) return bad('Requête invalide');
    const email = String(b.email || '').trim().toLowerCase();
    if (!okEmail(email)) return bad('Adresse email invalide');
    if (!env.BREVO_KEY && !env.RESEND_KEY) return bad('Envoi des e-mails non activé pour le moment. Contacte le support.', 503);
    const user = await getUser(env, email);
    const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM resets WHERE email = ? AND exp > ?').bind(email, Date.now() + 1800000 - 3600000).first();
    if (user && (!recent || recent.n < 3)) {
      const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', r = crypto.getRandomValues(new Uint8Array(8));
      const code = [...r].map(x => A[x % A.length]).join('');
      await env.DB.prepare('DELETE FROM resets WHERE exp < ?').bind(Date.now()).run();
      await env.DB.prepare('INSERT INTO resets (th, email, exp, tries) VALUES (?, ?, ?, 0)').bind(await sha256(email + ':' + code), email, Date.now() + 1800000).run();
      const to = env.MAIL_TO || email;
      const html = '<div style="font-family:Arial,sans-serif;font-size:15px"><p>Bonjour ' + clean(user.name, 40).replace(/[<>&]/g, '') + ', tu as demandé un nouveau mot de passe ROUTIA pour le compte <b>' + email.replace(/[<>&]/g, '') + '</b>.</p><p>Code : <b style="font-size:22px;letter-spacing:3px">' + code + '</b></p><p>Il est valable 30 minutes. Dans l\'appli : Connexion → « Mot de passe oublié ? » → saisis l\'e-mail, ce code et ton nouveau mot de passe.</p><p style="color:#888">Si tu n\'as rien demandé, ignore ce message : ton mot de passe ne change pas.</p></div>';
      const subject = 'ROUTIA — code de réinitialisation du mot de passe', from = env.MAIL_FROM || 'hedirabhipro@gmail.com';
      try {
        if (env.BREVO_KEY) await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': env.BREVO_KEY, 'Content-Type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ sender: { name: 'ROUTIA', email: from }, to: [{ email: to }], subject, htmlContent: html }) });
        else await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + env.RESEND_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from: env.RESEND_FROM || 'ROUTIA <onboarding@resend.dev>', to: [to], subject, html }) });
      } catch {}
    }
    return json({ ok: true }, 200, headers);
  }
  if (path === '/auth/reset' && request.method === 'POST') {
    if (limited('reset:' + ip, 20, 3600000)) return bad('Trop d\'essais, réessaie plus tard', 429);
    const b = await body(); if (!b) return bad('Requête invalide');
    const email = String(b.email || '').trim().toLowerCase(), code = String(b.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!okEmail(email) || code.length !== 8 || !okKey(b.newpw)) return bad('Informations invalides');
    const row = await env.DB.prepare('SELECT th, exp, tries FROM resets WHERE email = ? AND exp > ? ORDER BY exp DESC LIMIT 1').bind(email, Date.now()).first();
    if (!row || row.tries >= 5) return bad('Code expiré ou invalide. Redemande un code.', 401);
    if (!safeEq(await sha256(email + ':' + code), row.th)) {
      await env.DB.prepare('UPDATE resets SET tries = tries + 1 WHERE th = ?').bind(row.th).run();
      return bad('Code incorrect', 401);
    }
    const salt = rnd(16);
    await env.DB.prepare('UPDATE users SET salt = ?, pwh = ?, fails = 0, locked_until = 0 WHERE email = ?').bind(salt, await sha256(b.newpw + ':' + salt), email).run();
    await env.DB.prepare('DELETE FROM sessions WHERE email = ?').bind(email).run();
    await env.DB.prepare('DELETE FROM resets WHERE email = ?').bind(email).run();
    return json({ ok: true }, 200, headers);
  }

  const ses = await sessionOf(request, env);
  if (!ses) return bad('Session expirée, reconnecte-toi', 401);
  const user = await getUser(env, ses.email);
  if (!user) return bad('Compte introuvable', 401);
  const noStore = { ...headers, 'Cache-Control': 'no-store' };

  if (path === '/auth/logout' && request.method === 'POST') {
    await env.DB.prepare('DELETE FROM sessions WHERE th = ?').bind(ses.th).run();
    return json({ ok: true }, 200, noStore);
  }
  if (path === '/me' && request.method === 'GET') return json({ user: pubUser(user), sync: readSync(user) }, 200, noStore);
  if (path === '/me' && request.method === 'PUT') {
    const b = await body(); if (!b) return bad('Requête invalide');
    const name = clean(b.name, 40) || user.name;
    await env.DB.prepare('UPDATE users SET name = ?, spec = ?, region = ? WHERE email = ?').bind(name, clean(b.spec, 120), clean(b.region, 60), ses.email).run();
    return json({ user: pubUser(await getUser(env, ses.email)) }, 200, noStore);
  }
  if (path === '/sync' && request.method === 'PUT') {
    if (limited('sync:' + ses.email, 30, 3600000)) return bad('Trop de sauvegardes, réessaie plus tard', 429);
    const b = await body(); if (!b) return bad('Requête invalide');
    const merged = mergeSync(readSync(user), cleanSync(b));
    const txt = JSON.stringify(merged);
    if (txt.length > SYNC_MAX) return bad('Historique trop gros', 413);
    await env.DB.prepare('UPDATE users SET sync = ?, sync_at = ? WHERE email = ?').bind(txt, Date.now(), ses.email).run();
    return json({ sync: merged }, 200, noStore);
  }
  if (path === '/auth/password' && request.method === 'POST') {
    const b = await body(); if (!b || !okKey(b.pw) || !okKey(b.newpw)) return bad('Mot de passe invalide');
    if (!(await checkPw(env, user, b.pw))) return bad('Mot de passe actuel incorrect', 401);
    const salt = rnd(16);
    await env.DB.prepare('UPDATE users SET salt = ?, pwh = ? WHERE email = ?').bind(salt, await sha256(b.newpw + ':' + salt), ses.email).run();
    await env.DB.prepare('DELETE FROM sessions WHERE email = ? AND th != ?').bind(ses.email, ses.th).run();
    return json({ ok: true }, 200, noStore);
  }
  if (path === '/auth/delete' && request.method === 'POST') {
    const b = await body(); if (!b || !okKey(b.pw)) return bad('Mot de passe invalide');
    if (!(await checkPw(env, user, b.pw))) return bad('Mot de passe incorrect', 401);
    await env.DB.prepare('DELETE FROM sessions WHERE email = ?').bind(ses.email).run();
    await env.DB.prepare('DELETE FROM users WHERE email = ?').bind(ses.email).run();
    return json({ ok: true }, 200, noStore);
  }
  return bad('Route inconnue', 404);
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin') || '';
    const list = allowedList(env), headers = cors(origin, list);
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (!list.includes(origin)) return json({ error: 'Origine non autorisée' }, request.method === 'GET' && url.pathname === '/' ? 405 : 403, headers);
    const ip = request.headers.get('CF-Connecting-IP') || 'inconnu';

    if (url.pathname === '/osm' && request.method === 'GET') return osm(url, headers, ctx);
    if (url.pathname.startsWith('/spots')) {
      if (!env.SPOTS) return json({ error: 'Signalements non activés (KV « SPOTS » manquant)' }, 503, headers);
      if (request.method === 'GET') return spotsGet(url, env, headers);
      if (request.method === 'POST' && url.pathname === '/spots') return spotsAdd(request, env, headers, ip);
      if (request.method === 'POST' && url.pathname === '/spots/vote') return spotsVote(request, env, headers, ip);
      return json({ error: 'Route inconnue' }, 404, headers);
    }
    if (url.pathname.startsWith('/auth/') || url.pathname === '/me' || url.pathname === '/sync') return accounts(request, env, headers, ip, url);
    if (request.method === 'POST' && url.pathname === '/paie') return paie(request, env, headers, ip);
    if (request.method === 'POST' && url.pathname === '/') return ai(request, env, headers, ip);
    return json({ error: 'Méthode non autorisée' }, 405, headers);
  },
};