/* ═══════════════════════════════════════════════════════
   ROUTIA — CONFIGURATION
   Seul fichier à modifier quand une adresse ou une clé change.
═══════════════════════════════════════════════════════ */
window.ROUTIA_CONFIG = {

  /* Adresse de ton Worker Cloudflare (proxy IA, voir GUIDE.md).
     Exemple : 'https://routia-ia.TON-PSEUDO.workers.dev'
     Tant que c'est vide, les agents IA affichent un message d'attente. */
  AI_PROXY_URL: 'https://routia-ia.rabhihedi3.workers.dev',

  /* Clé TomTom (trafic en direct, parkings PL, garages, AS 24, carte).
     Récupère-la sur https://developer.tomtom.com → Dashboard → Keys, et colle-la entre les guillemets. */
  TOMTOM_KEY: '362sIU0SYsjmLDIdclwtBT5atfEjpzay',

  PAGES: {
    /* Pages incluses dans l'app */
    stats:            'stats.html',
    chrono:           'chrono.html',
    chronoMini:       'chrono-mini.html',
    alertes:          'alertes.html',
    alertesCompact:   'alertes.html?compact',
    mission:          'mission.html',
    carburant:        'carburant.html',
    carburantCompact: 'carburant.html?compact',
    services:         'services.html',
    servicesCompact:  'services.html?compact',
    carte:            'carte.html',
    itineraire:       'itineraire.html',
    agents:           'agents.html',
    sante:            'sante.html',
    cgu:              'cgu.html',
    sources:          'sources.html',
    communaute:       'communaute.html',

    /* Pages encore hébergées sur tes anciens sites Netlify */
    urgence:         'https://effulgent-pony-d50442.netlify.app/',
    confidentialite: 'https://tourmaline-scone-3c852a.netlify.app/',
    suppression:     'https://brilliant-pothos-c53de0.netlify.app/',
  },
};
