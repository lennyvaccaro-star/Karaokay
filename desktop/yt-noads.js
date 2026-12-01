// Module anti-pub pour le lecteur YouTube (exécuté dans la page du lecteur).
// 1) retire les pubs de la réponse du lecteur avant qu'elles ne soient programmées ;
// 2) filet de sécurité : si une pub s'affiche quand même, elle est coupée et sautée.
(() => {
  if (window.__kkNoAds) return;
  window.__kkNoAds = true;

  const KEYS = ['adPlacements', 'playerAds', 'adSlots', 'adBreakHeartbeatParams'];
  const prune = (o) => {
    if (o && typeof o === 'object') {
      for (const k of KEYS) if (k in o) delete o[k];
      if (o.playerResponse) prune(o.playerResponse);
      if (o.response) prune(o.response);
      if (o.args && o.args.raw_player_response) prune(o.args.raw_player_response);
    }
    return o;
  };

  const jp = JSON.parse;
  JSON.parse = function () { return prune(jp.apply(this, arguments)); };
  const rj = Response.prototype.json;
  Response.prototype.json = function () { return rj.apply(this, arguments).then(prune); };
  let ipr;
  try {
    Object.defineProperty(window, 'ytInitialPlayerResponse', {
      configurable: true,
      get() { return ipr; },
      set(v) { ipr = prune(v); },
    });
  } catch (e) {}

  let mutedByUs = false;
  const tick = () => {
    const player = document.querySelector('.html5-video-player');
    const video = document.querySelector('video');
    const adOn = !!(player && player.classList.contains('ad-showing'));
    if (adOn && video) {
      if (!video.muted) { video.muted = true; mutedByUs = true; }
      if (isFinite(video.duration) && video.duration > 0) video.currentTime = video.duration;
      document.querySelectorAll('.ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button, .ytp-ad-overlay-close-button')
        .forEach((b) => { try { b.click(); } catch (e) {} });
    } else if (!adOn && mutedByUs && video) {
      video.muted = false; mutedByUs = false;
    }
  };
  setInterval(tick, 200);
})();
