/* ═══════════════════════════════════════════════════════
   ROUTIA — Carte conducteur (v10.4)
   1. Téléchargement de la carte à travers le tachygraphe (service BLE « Download »,
      messages de l'annexe IC, appendice 7 : 35, 36 06, 83, 37).
   2. Lecture du fichier .ddd : activités jour par jour (EF 0504).
   Le téléchargement n'a PAS encore été validé sur un vrai tachygraphe.
═══════════════════════════════════════════════════════ */
(function (root) {
  const SERVICE = 'eef90782-55dd-4388-b80b-695aba7a69b5';
  const FIFO = '29d3a479-1592-47df-80a4-afa742d369bb';
  const CREDITS = 'db9c4128-bff3-41fe-a306-fb6f9a8aeb2d';
  const MODES = ['rest', 'dispo', 'work', 'drive'];
  const hex = a => Array.from(a, b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');

  /* ---------- Fichier carte ----------
     Suite de blocs : identifiant (2 octets), type (1), longueur (2), données.
     Type 00 = données 1re génération, 02 = 2e génération (01 / 03 = signatures). */
  function blocks(b) {
    const out = [];
    let i = 0;
    while (i + 5 <= b.length) {
      const fid = (b[i] << 8) | b[i + 1], type = b[i + 2], len = (b[i + 3] << 8) | b[i + 4];
      if (i + 5 + len > b.length) return null;
      out.push({ fid, type, data: b.slice(i + 5, i + 5 + len) });
      i += 5 + len;
    }
    return i === b.length && out.length ? out : null;
  }

  /* Enregistrements journaliers dans le tampon circulaire : on remonte du plus récent au plus ancien. */
  function days(ef) {
    if (!ef || ef.length < 16) return [];
    const u16 = o => (ef[o] << 8) | ef[o + 1];
    const oldest = u16(0), newest = u16(2), ring = ef.slice(4), n = ring.length;
    if (oldest >= n || newest >= n) return [];
    const r8 = o => ring[((o % n) + n) % n];
    const r16 = o => (r8(o) << 8) | r8(o + 1);
    const out = [];
    let pos = newest, seen = 0;
    for (;;) {
      const prev = r16(pos), len = r16(pos + 2);
      if (len < 12 || len > n || (len - 12) % 2) break;
      seen += len;
      if (seen > n) break;
      const date = (r16(pos + 4) * 65536 + r16(pos + 6)) * 1000;
      const changes = [];
      for (let o = 12; o < len; o += 2) {
        const w = r16(pos + o);
        changes.push({ crew: !!(w & 0x4000), out: !!(w & 0x2000), mode: MODES[(w >> 11) & 3], min: w & 0x7FF });
      }
      if (date > 0) out.push({ date, changes });
      if (pos === oldest || !prev) break;
      pos = (pos - prev + n) % n;
    }
    return out.reverse();
  }

  /* Périodes { mode, start, end } en millisecondes (la carte est en heure UTC).
     Carte retirée sans saisie manuelle : activité inconnue, on n'invente rien. */
  function periods(list, now) {
    const out = [];
    list.forEach(d => {
      const c = d.changes.filter(x => x.min < 1440).sort((a, b) => a.min - b.min);
      c.forEach((x, i) => {
        if (x.out && !x.crew) return;
        const start = d.date + x.min * 60000;
        const end = Math.min(d.date + (i + 1 < c.length ? c[i + 1].min : 1440) * 60000, now);
        if (end <= start) return;
        const last = out[out.length - 1];
        if (last && last.mode === x.mode && last.end === start) last.end = end;
        else out.push({ mode: x.mode, start, end });
      });
    });
    return out;
  }

  /* opts.until : heure de fin de lecture de la carte (la journée en cours s'arrête là). */
  function parse(bytes, opts = {}) {
    const b = Uint8Array.from(bytes);
    const list = blocks(b);
    if (!list) throw new Error('Ce fichier n\'est pas un fichier de carte conducteur.');
    const ef = list.find(x => x.fid === 0x0504 && x.type === 2) || list.find(x => x.fid === 0x0504 && x.type === 0);
    if (!ef) throw new Error('Aucune activité dans ce fichier (fichier du véhicule, ou carte incomplète).');
    const d = days(ef.data);
    /* Dernière activité de la carte : sans heure de lecture connue, on ne prolonge pas jusqu'à maintenant. */
    let until = opts.until;
    if (!until && d.length) {
      const last = d[d.length - 1];
      until = last.date + Math.max(0, ...last.changes.map(c => c.min)) * 60000;
    }
    const p = periods(d, Math.min(until || 0, Date.now()));
    if (!p.length) throw new Error('La carte ne contient aucune période exploitable.');
    return { periods: p, from: p[0].start, to: p[p.length - 1].end };
  }

  /* ---------- Téléchargement par Bluetooth ---------- */
  const frame = msg => { const f = [0x80, 0xEE, 0xF0, msg.length, ...msg]; return [...f, f.reduce((t, x) => t + x, 0) & 0xFF]; };
  const unframe = m => {
    if (!m || m.length < 4 || (m[0] & 0xC0) !== 0x80) return m;
    let len = m[0] & 0x3F, i = 3;
    if (!len) { len = m[3]; i = 4; }
    return m.length >= i + len ? m.slice(i, i + len) : m;
  };
  const REASONS = {
    0x10: 'refus général', 0x11: 'service non pris en charge', 0x12: 'demande non prise en charge',
    0x22: 'conditions non remplies', 0x31: 'demande hors limites', 0x33: 'accès refusé (carte entreprise peut-être exigée)',
    0x50: 'téléchargement refusé (carte entreprise peut-être exigée)', 0xFA: 'aucune carte lisible dans le lecteur 1'
  };
  const refusal = r => Object.assign(new Error('Le tachygraphe refuse : ' + (REASONS[r[2]] || 'code ' + hex([r[2] ?? 0]))), { code: 'refused', nrc: r[2] });

  /* io : { send(octets), next(délai) → message reçu }. kwp : messages emballés ou non. */
  async function transfer(io, kwp, progress) {
    const ask = async (msg, wait = 10000) => {
      await io.send(kwp ? frame(msg) : msg);
      for (;;) {
        const r = unframe(await io.next(wait));
        if (r[0] === 0x7F && r[2] === 0x78) { wait = 120000; continue; }   // le tachy lit la carte : on patiente
        return r;
      }
    };
    let r = await ask([0x35, 0x00, 0x00, 0x00, 0x00, 0x00, 0xFF, 0xFF, 0xFF, 0xFF]);
    if (r[0] !== 0x75) throw refusal(r);
    r = await ask([0x36, 0x06, 0x01], 45000);
    if (r[0] !== 0x76) throw refusal(r);
    /* Réponse en plusieurs parties (compteur sur 2 octets) ou d'un seul tenant. */
    const data = [];
    const several = r.length > 4 && r[2] === 0 && r[3] === 1;
    if (!several) data.push(...r.slice(2));
    else {
      for (let counter = 1; ; counter++) {
        if (r[0] !== 0x76 || ((r[2] << 8) | r[3]) !== counter) throw new Error('Transfert interrompu (partie manquante).');
        const part = r.slice(4);
        for (const x of part) data.push(x);
        progress?.(data.length);
        if (part.length < 251) break;   // 255 octets utiles moins SID, TREP et compteur
        const n = counter + 1;
        r = await ask([0x83, 0x76, n >> 8, n & 0xFF]);
      }
    }
    try { await ask([0x37], 4000); } catch {}
    return Uint8Array.from(data);
  }

  /* gatt : connexion déjà ouverte au tachygraphe. kwp : true pour Stoneridge. */
  async function download(gatt, { kwp = false, log = () => {}, progress, wait } = {}) {
    let svc;
    try { svc = await gatt.getPrimaryService(SERVICE); }
    catch { throw Object.assign(new Error('Ce tachygraphe ne propose pas le téléchargement par Bluetooth.'), { code: 'noservice' }); }
    const fifo = await svc.getCharacteristic(FIFO), cred = await svc.getCharacteristic(CREDITS);
    const inbox = [];
    let waiter = null, avail = 0, parts = null, total = 0, closed = false, chain = Promise.resolve();
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    /* v10.22 : une seule écriture Bluetooth à la fois (journal de Tio Max : « GATT operation failed » quand le crédit
       et le message partaient en même temps) */
    let gq = Promise.resolve();
    const gw = fn => { const job = gq.then(fn, fn); gq = job.catch(() => {}); return job; };
    const credit = n => gw(() => cred.writeValueWithoutResponse(Uint8Array.of(n)));
    const onCred = e => { const c = new Uint8Array(e.target.value.buffer)[0]; log('rx', '← [carte] crédits ' + hex([c])); if (c === 0xFF) closed = true; else avail += c; };
    const onFifo = e => {
      const p = new Uint8Array(e.target.value.buffer);
      chain = chain.then(() => credit(1)).catch(() => {});
      if (p[0] >= 1 && p[1] === 1) { total = p[0]; parts = []; }
      if (!parts) return;
      for (let i = 2; i < p.length; i++) parts.push(p[i]);
      if (p[1] < total) return;
      const msg = parts; parts = null;
      log('rx', '← [carte] ' + hex(msg.slice(0, 8)) + (msg.length > 8 ? ' … (' + msg.length + ' octets)' : ''));
      if (waiter) { const w = waiter; waiter = null; w(msg); } else inbox.push(msg);
    };
    cred.addEventListener('characteristicvaluechanged', onCred);
    fifo.addEventListener('characteristicvaluechanged', onFifo);
    const io = {
      async send(msg) {
        const n = Math.max(1, Math.ceil(msg.length / 18));
        const until = Date.now() + 5000;
        while (!avail && Date.now() < until && !closed) await sleep(50);
        if (closed || !avail) throw new Error('Le tachygraphe a fermé le canal de téléchargement.');
        log('tx', '→ [carte] ' + hex(msg));
        for (let i = 0; i < n; i++) {
          avail = Math.max(0, avail - 1);
          const pkt = Uint8Array.from([i ? 0 : n, i + 1, ...msg.slice(i * 18, (i + 1) * 18)]);
          try { await gw(() => fifo.writeValueWithoutResponse(pkt)); }
          catch (e) { await sleep(300); await gw(() => fifo.writeValueWithoutResponse(pkt)); }   // un essai de plus
        }
      },
      next(ms) {
        if (inbox.length) return Promise.resolve(inbox.shift());
        return new Promise((ok, ko) => {
          const t = setTimeout(() => { waiter = null; ko(Object.assign(new Error('Le tachygraphe ne répond pas.'), { code: 'timeout' })); }, ms);
          waiter = m => { clearTimeout(t); ok(m); };
        });
      }
    };
    try {
      log('in', 'Carte : ouverture du canal de téléchargement');
      await cred.startNotifications(); await sleep(1500);
      await fifo.startNotifications(); await sleep(1500);
      /* v10.15 : comme pour le suivi en direct, jusqu'à 45 s et plusieurs essais (le tachy peut demander une confirmation) */
      const until = Date.now() + 45000;
      for (let a = 0; !avail && Date.now() < until; a++) {
        if (a === 1 && wait) wait('Si le tachygraphe affiche une question, appuie sur OK…');
        /* v10.22 : plus de « réouverture » (crédit FF) : sur le DTCO, ça coupe tout le Bluetooth */
        closed = false;
        await credit(1);
        const t1 = Date.now() + 5000;
        while (!avail && !closed && Date.now() < t1) await sleep(100);
      }
      if (!avail) throw Object.assign(new Error('Le canal de téléchargement ne s\'ouvre pas.'), { code: 'nocredits' });
      log('in', 'Carte : canal ouvert (' + avail + ' crédit)');
      await sleep(300); await credit(7);
      /* v10.12 : appendice 7 — StartCommunication (81), puis session de diagnostic (10 81), puis demande de la carte */
      const open = async framed => {
        inbox.length = 0;
        if (framed) { await io.send([0x81, 0xEE, 0xF0, 0x81, 0xE0]); await io.next(4000).catch(() => log('er', 'Carte : pas de réponse à StartCommunication')); }
        await io.send(framed ? frame([0x10, 0x81]) : [0x10, 0x81]);
        await io.next(4000).catch(() => log('er', 'Carte : pas de réponse à l\'ouverture de session (10 81)'));
      };
      /* Stoneridge : toujours emballé */
      if (kwp) { await open(true); return await transfer(io, true, progress); }
      /* v10.22 : VDO aussi répond aux messages emballés (KWP2000) : C1 EA 8F au StartCommunication (DTCO de Tio Max).
         On commence donc par là ; message direct seulement si le tachy ne répond pas. */
      /* v10.23 : le DTCO ne répond qu'après ~15 s une fois le canal ouvert (journaux de Tio Max) :
         on renvoie le StartCommunication toutes les 5 s pendant 40 s avant d'abandonner. */
      let hello = null;
      const helloUntil = Date.now() + 40000;
      for (let a = 0; !hello && Date.now() < helloUntil; a++) {
        if (a === 1 && wait) wait('Le tachygraphe prépare la lecture de ta carte, patiente…');
        inbox.length = 0;
        if (avail) await io.send([0x81, 0xEE, 0xF0, 0x81, 0xE0]);   // sans crédit, on attend juste la réponse
        else log('in', 'Carte : en attente du tachygraphe…');
        hello = await io.next(5000).catch(() => null);
        if (hello && (unframe(hello)[0] !== 0xC1)) { log('er', 'Carte : réponse inattendue au StartCommunication ' + hex(hello)); hello = null; }
      }
      if (hello) {
        log('in', 'Carte : session KWP2000 ouverte');
        await sleep(150);
        await io.send(frame([0x10, 0x81]));
        await io.next(4000).catch(() => log('er', 'Carte : pas de réponse à l\'ouverture de session (10 81)'));
        await sleep(150);
        return await transfer(io, true, progress);
      }
      throw Object.assign(new Error('Le tachygraphe n\'a pas répondu à la demande de lecture de la carte.'), { code: 'timeout' });
    } finally {
      cred.removeEventListener('characteristicvaluechanged', onCred);
      fifo.removeEventListener('characteristicvaluechanged', onFifo);
      try { await credit(0xFF); } catch {}
    }
  }

  const api = { SERVICE, parse, download, transfer, blocks, days, periods, frame };
  if (typeof module !== 'undefined') module.exports = api; else root.CARD = api;
})(typeof window !== 'undefined' ? window : globalThis);
