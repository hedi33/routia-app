/* ROUTIA — mention discrète « appli non officielle » + lien vers la source officielle.
   Usage : <script src="legal.js" data-src="URL" data-label="Nom" data-into="#selecteur"></script> */
(function () {
  if (new URLSearchParams(location.search).has('compact')) return;
  var s = document.currentScript, src = s.dataset.src, lbl = s.dataset.label;
  function openSources(e) {
    e.preventDefault();
    try { if (parent && parent !== window && parent.openPage) return parent.openPage('sources', 'SOURCES OFFICIELLES'); } catch (x) {}
    location.href = 'sources.html';
  }
  function add() {
    var d = document.createElement('div');
    d.className = 'routia-legal';
    d.style.cssText = 'font-size:10px;line-height:1.5;color:#5A6D8A;text-align:center;padding:14px 16px 18px';
    d.innerHTML = 'ROUTIA est une application indépendante et non officielle : elle ne représente aucune administration.' +
      (src ? ' Source officielle : <a href="' + src + '" target="_blank" rel="noopener" style="color:#8A9BBE">' + lbl + '</a> ·' : '') +
      ' <a href="sources.html" class="all" style="color:#8A9BBE">Toutes les sources</a>';
    d.querySelector('.all').addEventListener('click', openSources);
    (document.querySelector(s.dataset.into) || document.body).appendChild(d);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add); else add();
})();
