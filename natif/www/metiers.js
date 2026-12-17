/* ROUTIA — Métiers du transport (inscription) et agent IA correspondant */
window.METIERS = [
  { g:'Marchandises générales', items:[
    ['Transport sous bâche / Tautliner', 'bache'],
    ['Transport en fourgon / caisse PL', 'general'],
    ['Caisse mobile / Mega-trailer', 'general'],
    ['Messagerie', 'general'],
    ['Livraison urbaine / Dernier kilomètre', 'general'],
    ['Transport VL (véhicule léger, utilitaire ≤ 3,5 t)', 'general'],
    ['Déménagement', 'general'],
    ['Transport de conteneurs (porte-conteneurs)', 'plateau'],
  ]},
  { g:'Température dirigée', items:[
    ['Transport frigorifique (frais / surgelé)', 'frigo'],
  ]},
  { g:'Vrac et citernes', items:[
    ['Citerne alimentaire', 'citerne'],
    ['Citerne hydrocarbures / carburants', 'citerne'],
    ['Citerne chimique', 'citerne'],
    ['Citerne pulvérulent (vrac sec)', 'citerne'],
    ['Citerne gaz / GNL', 'citerne'],
    ['Benne (TP, vrac, céréalier)', 'bache'],
    ['Fond mouvant', 'bache'],
    ['Ampliroll / Polybenne', 'general'],
    ['Toupie béton (malaxeur)', 'general'],
  ]},
  { g:'Matières dangereuses', items:[
    ['Transport de matières dangereuses (ADR)', 'adr'],
  ]},
  { g:'Charges lourdes et engins', items:[
    ['Porte-char / Porte-engins', 'exceptional'],
    ['Convoi exceptionnel', 'exceptional'],
    ['Plateau / Charges lourdes', 'plateau'],
    ['Plateau grue (camion-grue)', 'plateau'],
    ['Porte-voitures', 'plateau'],
    ['Grumier (transport de bois)', 'plateau'],
  ]},
  { g:'Animaux', items:[
    ['Transport d\'animaux vivants (bétaillère)', 'animaux'],
  ]},
  { g:'Autres', items:[
    ['Transport international', 'international'],
    ['Dépannage / Remorquage PL', 'general'],
    ['Autre spécialité', 'general'],
  ]},
];

/* Agent IA lié à un métier (anciens profils compris) */
window.agentForMetier = (label) => {
  for (const g of window.METIERS) for (const [l, a] of g.items) if (l === label) return a;
  const old = { 'Général':'general','Bâché':'bache','Frigo':'frigo','Exceptionnel':'exceptional','ADR':'adr','Animaux':'animaux','Citerne':'citerne','Plateau':'plateau','International':'international' };
  return old[label] || 'general';
};
