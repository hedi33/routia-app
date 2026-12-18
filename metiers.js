/* ROUTIA — Métiers du transport (inscription) et agent IA correspondant */
window.METIERS = [
  { g:'Marchandises générales', items:[
    ['Transport sous bâche / Tautliner', 'bache'],
    ['Transport en fourgon / caisse PL', 'fourgon'],
    ['Caisse mobile / Mega-trailer', 'caisse_mobile'],
    ['Messagerie', 'messagerie'],
    ['Livraison urbaine / Dernier kilomètre', 'urbain'],
    ['Transport VL (véhicule léger, utilitaire ≤ 3,5 t)', 'vl'],
    ['Déménagement', 'demenagement'],
    ['Transport de conteneurs (porte-conteneurs)', 'conteneur'],
  ]},
  { g:'Température dirigée', items:[
    ['Transport frigorifique (frais / surgelé)', 'frigo'],
  ]},
  { g:'Vrac et citernes', items:[
    ['Citerne alimentaire', 'citerne_alim'],
    ['Citerne hydrocarbures / carburants', 'citerne_hydro'],
    ['Citerne chimique', 'citerne_chimie'],
    ['Citerne pulvérulent (vrac sec)', 'citerne_pulv'],
    ['Citerne gaz / GNL', 'citerne_gaz'],
    ['Benne (TP, vrac, céréalier)', 'benne'],
    ['Fond mouvant', 'fond_mouvant'],
    ['Ampliroll / Polybenne', 'ampliroll'],
    ['Toupie béton (malaxeur)', 'toupie'],
  ]},
  { g:'Matières dangereuses', items:[
    ['Transport de matières dangereuses (ADR)', 'adr'],
  ]},
  { g:'Charges lourdes et engins', items:[
    ['Porte-char / Porte-engins', 'porte_char'],
    ['Convoi exceptionnel', 'convoi'],
    ['Plateau / Charges lourdes', 'plateau'],
    ['Plateau grue (camion-grue)', 'plateau_grue'],
    ['Porte-voitures', 'porte_voitures'],
    ['Grumier (transport de bois)', 'grumier'],
  ]},
  { g:'Animaux', items:[
    ['Transport d\'animaux vivants (bétaillère)', 'animaux'],
  ]},
  { g:'Autres', items:[
    ['Transport international', 'international'],
    ['Dépannage / Remorquage PL', 'depannage'],
    ['Autre spécialité', 'autre'],
  ]},
];

/* Agent IA lié à un métier (anciens profils compris) */
window.agentForMetier = (label) => {
  for (const g of window.METIERS) for (const [l, a] of g.items) if (l === label) return a;
  const old = { 'Général':'general','Bâché':'bache','Frigo':'frigo','Exceptionnel':'convoi','ADR':'adr','Animaux':'animaux','Citerne':'citerne_hydro','Plateau':'plateau','International':'international' };
  return old[label] || 'general';
};
