/* ROUTIA natif : le chrono manuel est caché, un petit lien l'ouvre pour ceux qui n'ont pas le Bluetooth. */
(() => {
  const top = window.parent;
  if (!top.Capacitor || !top.Capacitor.isNativePlatform()) return;
  const mini = !!document.getElementById('modes');
  const manual = () => { try { return localStorage.getItem('routia_manuel') === '1'; } catch { return false; } };
  const style = document.createElement('style');
  style.textContent = `#notifCard{display:none!important}
    body.sans-manuel .mode-bar, body.sans-manuel #timerCard, body.sans-manuel #autoCard,
    body.sans-manuel .modes, body.sans-manuel .main{display:none!important}
    #natifBox{text-align:center;padding:8px 4px 12px}
    #natifBox .go{width:100%;border:none;border-radius:12px;background:#FFAA00;color:#000;font-weight:800;padding:12px;font-size:14px}
    #natifBox .lien{background:none;border:none;color:#8A9BBE;text-decoration:underline;font-size:12px;margin-top:10px}`;
  document.head.appendChild(style);
  const box = document.createElement('div');
  box.id = 'natifBox';
  box.innerHTML = '<button class="go">📡 Connecter mon tachygraphe</button><button class="lien"></button>';
  const [go, link] = box.querySelectorAll('button');
  go.onclick = () => top.openTachy('');
  link.onclick = () => {
    /* en quittant le manuel, on arrête le chrono pour qu'il ne tourne pas caché */
    if (manual()) { RSE.stop(); localStorage.setItem('routia_manuel', '0'); } else localStorage.setItem('routia_manuel', '1');
    update();
  };
  const anchor = document.querySelector('.mode-bar') || document.getElementById('modes');
  anchor.before(box);
  function update() {
    let v = null; try { v = JSON.parse(localStorage.getItem('routia_tachy_view')); } catch {}
    const live = !!(v && v.d && Date.now() - v.at < 120000);
    document.body.classList.toggle('sans-manuel', live || !manual());
    box.hidden = live;
    go.hidden = manual();
    link.textContent = manual() ? 'Masquer le chrono manuel' : 'Pas de Bluetooth ? Ouvrir le chrono manuel';
  }
  update();
  setInterval(update, 1000);
  window.addEventListener('storage', update);
})();
