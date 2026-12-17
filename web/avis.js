/* Information affichée une seule fois : politique de confidentialité v3.0 */
(function () {
  const CLE = 'routia_avis_v3';
  try { if (localStorage.getItem(CLE)) return; } catch (e) { return; }
  const url = (window.ROUTIA_CONFIG && window.ROUTIA_CONFIG.confidentialite) || 'https://tourmaline-scone-3c852a.netlify.app/';
  const d = document.createElement('div');
  d.id = 'avisConf';
  d.setAttribute('role', 'dialog');
  d.setAttribute('aria-modal', 'true');
  d.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.75);display:flex;align-items:center;justify-content:center;padding:20px';
  d.innerHTML = '<div style="max-width:380px;width:100%;background:#0d1117;border:1px solid rgba(255,170,0,.35);border-radius:16px;padding:22px;color:#e8eaf0;font-size:15px;line-height:1.6">'
    + '<p style="margin:0 0 14px">Nouveau : tes activités sont maintenant sauvegardées sur ton compte ROUTIA. Tu les retrouves sur un autre téléphone. Notre politique de confidentialité a été mise à jour.</p>'
    + '<p style="margin:0 0 18px"><a target="_blank" rel="noopener" style="color:#FFAA00">Lire la politique de confidentialité</a></p>'
    + '<button type="button" style="width:100%;border:0;border-radius:10px;padding:13px;background:#FFAA00;color:#040608;font-weight:700;font-size:15px">J’ai compris</button></div>';
  d.querySelector('a').href = url;
  d.querySelector('button').onclick = function () {
    try { localStorage.setItem(CLE, '1'); } catch (e) {}
    d.remove();
  };
  document.body.appendChild(d);
})();
