/* ROUTIA — thème D : animations d'entrée et retour tactile. Aucune logique métier, aucun accès Bluetooth. */
(function(){
  var reduce=false;try{reduce=matchMedia('(prefers-reduced-motion: reduce)').matches}catch(e){}
  function reveal(){
    var sel='.card,.section-card,.timer-card,.kpi,.block,.new-tachy,.q,.rse-item,.mode-bar,.controls';
    var els=[].slice.call(document.querySelectorAll(sel)).filter(function(e){return !e.closest('.rv')&&!e.classList.contains('rv')&&e.offsetParent!==null});
    els.slice(0,24).forEach(function(e,i){
      if(reduce)return;
      e.classList.add('rv');
      setTimeout(function(){e.classList.add('in')},60+i*55);
    });
  }
  function ready(f){document.readyState!=='loading'?f():document.addEventListener('DOMContentLoaded',f)}
  ready(function(){reveal();setTimeout(reveal,600)});
  document.addEventListener('visibilitychange',function(){if(!document.hidden)reveal()});
})();
