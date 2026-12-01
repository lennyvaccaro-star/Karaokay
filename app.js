/* Karaokay — karaoké jukebox (PWA) · concept de Lenny Vaccaro · © 2026 Lenny Vaccaro
   Vidéos : YouTube IFrame API · Paroles synchronisées : LRCLIB · Micros : WebRTC via PeerJS */
{
'use strict';

// ---------- utilitaires ----------
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const store = {
  get(k, d) { try { const v = localStorage.getItem('kk.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('kk.' + k, JSON.stringify(v)); } catch {} },
};
const decodeEnt = (s) => { const t = document.createElement('textarea'); t.innerHTML = s; return t.value; };
const fmtDur = (s) => (!s && s !== 0) ? '' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const fmtOff = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1).replace('.', ',') + ' s';
const fmtPts = (v) => Math.round(v).toLocaleString('fr-FR');
const rankTxt = (r) => (r === 1 ? '1er' : r + 'e');
const icon = (d) => `<svg class="i" viewBox="0 0 24 24">${d}</svg>`;
const IC = {
  x: icon('<path d="M18 6 6 18M6 6l12 12"/>'),
  up: icon('<path d="m6 15 6-6 6 6"/>'),
  play: icon('<path d="m7 4 13 8-13 8z"/>'),
  plus: icon('<path d="M12 5v14M5 12h14"/>'),
};
async function fetchJSON(url, ms = 8000) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms);
  try { const r = await fetch(url, { signal: ac.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); }
  finally { clearTimeout(t); }
}
let toastT;
function toast(msg) {
  document.querySelectorAll('.toast').forEach((e) => e.remove());
  const el = document.createElement('div'); el.className = 'toast'; el.textContent = msg;
  document.body.appendChild(el); clearTimeout(toastT); toastT = setTimeout(() => el.remove(), 2600);
}
let wakeLock = null;
async function keepAwake() { try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => (wakeLock = null)); } } catch {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && awake) keepAwake(); });
let awake = false;

const params = new URLSearchParams(location.search);
const MIC_CODE = (params.get('mic') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
const PEER_PREFIX = 'karaokay-k7-';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

// ---------- son : clics, ouverture et musique des menus (tout est synthétisé, aucun fichier) ----------
const Snd = (() => {
  let ctx = null, out = null, sfx = null, mus = null, rev = null, splashBus = null;
  const uiOn = () => store.get('uisnd', true) !== false;
  const musOn = () => store.get('music', true) !== false;
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  function init() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); return true; }
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      out = ctx.createGain(); out.gain.value = 0.85; out.connect(ctx.destination);
      sfx = ctx.createGain(); sfx.gain.value = 0.55; sfx.connect(out);
      mus = ctx.createGain(); mus.gain.value = 0; mus.connect(out);
      const len = Math.floor(ctx.sampleRate * 2.2), ir = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.5); }
      rev = ctx.createConvolver(); rev.buffer = ir; const rg = ctx.createGain(); rg.gain.value = 0.35; rev.connect(rg); rg.connect(out);
      return true;
    } catch { return false; }
  }
  const running = () => ctx && ctx.state === 'running';
  // --- briques de base ---
  function env(g, t, a, peak, d) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }
  function tone(f0, f1, dur, type = 'sine', vol = 0.12, when = 0, dest = sfx) {
    const t = ctx.currentTime + when, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    env(g, t, 0.006, vol, dur); o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.05);
  }
  let noiseBuf = null;
  function noise(t, dur, type, freq, q, vol, dest) {
    if (!noiseBuf) { noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuf; f.type = type; f.frequency.value = freq; f.Q.value = q;
    env(g, t, 0.002, vol, dur); s.connect(f); f.connect(g); g.connect(dest); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
  }
  // --- instruments funk ---
  function kick(t, v, d) { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12); env(g, t, 0.003, 0.9 * v, 0.32); o.connect(g); g.connect(d); o.start(t); o.stop(t + 0.4); noise(t, 0.015, 'highpass', 3000, 0.7, 0.15 * v, d); }
  function snare(t, v, d) { noise(t, 0.16, 'bandpass', 1900, 0.8, 0.5 * v, d); const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(160, t + 0.08); env(g, t, 0.002, 0.3 * v, 0.1); o.connect(g); g.connect(d); o.start(t); o.stop(t + 0.15); }
  function hat(t, v, open, d) { noise(t, open ? 0.22 : 0.035, 'highpass', 7500, 0.6, 0.22 * v, d); }
  function bass(t, m, dur, v, d) {
    const f = mtof(m), o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), lp = ctx.createBiquadFilter(), g = ctx.createGain();
    o1.type = 'sawtooth'; o2.type = 'square'; o1.frequency.value = f; o2.frequency.value = f / 2;
    lp.type = 'lowpass'; lp.Q.value = 9; lp.frequency.setValueAtTime(2200, t); lp.frequency.exponentialRampToValueAtTime(280, t + 0.13);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.42 * v, t + 0.005); g.gain.setTargetAtTime(0.0001, t + dur * 0.8, 0.03);
    o1.connect(lp); o2.connect(lp); lp.connect(g); g.connect(d); o1.start(t); o2.start(t); o1.stop(t + dur + 0.2); o2.stop(t + dur + 0.2);
  }
  function clav(t, notes, v, d) {
    for (const m of notes) {
      const o = ctx.createOscillator(), hp = ctx.createBiquadFilter(), pk = ctx.createBiquadFilter(), g = ctx.createGain();
      o.type = 'square'; o.frequency.value = mtof(m); o.detune.value = (Math.random() - 0.5) * 8;
      hp.type = 'highpass'; hp.frequency.value = 500; pk.type = 'peaking'; pk.frequency.value = 2200; pk.gain.value = 8;
      env(g, t, 0.003, 0.055 * v, 0.11); o.connect(hp); hp.connect(pk); pk.connect(g); g.connect(d); o.start(t); o.stop(t + 0.2);
    }
  }
  function brass(t, notes, v, d, len = 0.32) {
    for (const m of notes) for (const det of [-9, 0, 9]) {
      const o = ctx.createOscillator(), lp = ctx.createBiquadFilter(), g = ctx.createGain();
      o.type = 'sawtooth'; o.frequency.value = mtof(m); o.detune.value = det;
      lp.type = 'lowpass'; lp.Q.value = 2; lp.frequency.setValueAtTime(500, t); lp.frequency.exponentialRampToValueAtTime(4200, t + 0.05); lp.frequency.exponentialRampToValueAtTime(900, t + len);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05 * v, t + 0.012); g.gain.setTargetAtTime(0.0001, t + len * 0.7, 0.06);
      o.connect(lp); lp.connect(g); g.connect(d); o.start(t); o.stop(t + len + 0.4);
    }
  }
  function choir(t, notes, dur, v, d) {
    const formants = [[800, 7, 1], [1150, 9, 0.55], [2900, 12, 0.22]];
    const bus = ctx.createGain(); bus.gain.setValueAtTime(0.0001, t); bus.gain.linearRampToValueAtTime(0.6 * v, t + 0.15); bus.gain.setValueAtTime(0.6 * v, t + dur * 0.55); bus.gain.exponentialRampToValueAtTime(0.0001, t + dur); bus.connect(d); bus.connect(rev);
    const fs = formants.map(([f, q, gg]) => { const b = ctx.createBiquadFilter(), g = ctx.createGain(); b.type = 'bandpass'; b.frequency.value = f; b.Q.value = q; g.gain.value = gg; b.connect(g); g.connect(bus); return b; });
    const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 5.3; lg.gain.value = 7; lfo.connect(lg); lfo.start(t); lfo.stop(t + dur + 0.3);
    for (const m of notes) for (const det of [-11, 0, 11]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = mtof(m); o.detune.value = det; lg.connect(o.detune);
      const g = ctx.createGain(); g.gain.value = 0.32; o.connect(g); fs.forEach((f) => g.connect(f)); o.start(t); o.stop(t + dur + 0.3);
    }
  }
  function crash(t, v, d) { noise(t, 1.4, 'highpass', 5000, 0.5, 0.18 * v, d); }

  // --- clics d'interface ---
  const KIT = {
    tick: () => { noise(ctx.currentTime, 0.03, 'bandpass', 3200, 1.2, 0.14, sfx); tone(1250, 950, 0.05, 'sine', 0.05); },
    chip: () => tone(1600, 1800, 0.045, 'sine', 0.06),
    pri: () => { tone(523, 523, 0.12, 'triangle', 0.1); tone(784, 784, 0.22, 'triangle', 0.09, 0.07); },
    back: () => tone(620, 380, 0.09, 'sine', 0.08),
    pop: () => { tone(380, 920, 0.08, 'sine', 0.11); noise(ctx.currentTime, 0.02, 'bandpass', 2400, 1.2, 0.05, sfx); },
    tap: () => { tone(1050, 700, 0.04, 'square', 0.035); noise(ctx.currentTime, 0.025, 'bandpass', 1800, 1.2, 0.12, sfx); },
    on: () => { tone(660, 660, 0.07, 'sine', 0.08); tone(990, 990, 0.12, 'sine', 0.07, 0.06); },
    off: () => tone(700, 420, 0.12, 'sine', 0.08),
    star: () => [1318, 1568, 2093].forEach((f, i) => tone(f, f, 0.18, 'sine', 0.05, i * 0.05)),
  };
  const kindOf = (el) => {
    if (el.matches('[data-close],#bCloseDrawer,#bHome,#mBack')) return 'back';
    if (el.matches('[data-tap],#mTap')) return 'tap';
    if (el.matches('[data-av]')) return 'pop';
    if (el.matches('#mGo,#bLocal,#bFull,#mMe,[data-mute]')) return el.matches('.muted,[data-mute]') ? 'off' : 'on';
    if (el.matches('.btn.pri,.btn.acc,.play,.it .ac button.go')) return 'pri';
    if (el.matches('.chip,[data-p],.it .ac button')) return 'chip';
    return 'tick';
  };
  document.addEventListener('pointerdown', (e) => {
    if (!ctx || !running()) return;
    if (musicWanted && musOn() && !playing) startMusic();
    const el = e.target.closest('button,a,.pl,summary,[role=button]');
    if (!el || el.disabled || !uiOn()) return;
    try { KIT[kindOf(el)](); } catch {}
  }, true);

  // --- boucle funky des menus (E dorien, 104 BPM, 4 mesures) ---
  const BPM = 104, STEP = 60 / BPM / 4;
  const BASS = [ // [pas, note midi, durée en pas] pour chaque mesure
    [[0, 40, 2], [3, 52, 1], [6, 40, 1], [8, 43, 1], [10, 45, 2], [12, 47, 1], [14, 50, 1], [15, 52, 1]],
    [[0, 40, 2], [3, 52, 1], [6, 40, 1], [8, 38, 1], [9, 40, 1], [12, 43, 1], [14, 45, 2]],
    [[0, 45, 2], [3, 57, 1], [6, 45, 1], [8, 47, 1], [10, 48, 1], [11, 49, 1], [14, 52, 2]],
    [[0, 40, 2], [3, 52, 1], [5, 50, 1], [6, 52, 1], [8, 43, 1], [10, 45, 1], [12, 40, 1], [13, 43, 1], [14, 45, 1], [15, 47, 1]],
  ];
  const CHORD = [[64, 67, 71, 74], [64, 67, 71, 74], [61, 64, 67, 71], [64, 67, 71, 74]];
  let playing = false, musicWanted = false, timer = null, nextT = 0, step = 0, bar = 0;
  function sched() {
    while (nextT < ctx.currentTime + 0.15) {
      const s = step, b = bar % 4, sw = s % 2 ? STEP * 0.12 : 0, t = nextT + sw, d = mus;
      if ([0, 7, 10].includes(s) || (b === 3 && s === 13) || (b === 1 && s === 14)) kick(t, s === 0 ? 1 : 0.8, d);
      if (s === 4 || s === 12) snare(t, 1, d);
      if (s === 9 || s === 15) snare(t, 0.18, d);
      hat(t, s % 4 === 2 ? 0.9 : s % 2 ? 0.35 : 0.6, s === 14 && b % 2 === 1, d);
      for (const [ps, m, len] of BASS[b]) if (ps === s) bass(t, m, len * STEP, 1, d);
      if ([2, 5, 10, 13].includes(s)) clav(t, CHORD[b], s === 2 || s === 10 ? 1 : 0.7, d);
      if ([1, 3, 9, 11].includes(s)) noise(t, 0.03, 'bandpass', 2600, 2, 0.06, d);
      if (b === 3 && (s === 12 || s === 14)) brass(t, s === 12 ? [64, 68, 71, 74] : [66, 69, 73, 76], 0.9, d, 0.2);
      if (b === 0 && s === 0 && bar > 0 && bar % 8 === 0) crash(t, 0.6, d);
      nextT += STEP; step = (step + 1) % 16; if (step === 0) bar++;
    }
  }
  function startMusic() {
    musicWanted = true;
    if (!musOn() || !ctx || playing) return;
    if (!running()) { ctx.resume().catch(() => {}); setTimeout(() => { if (musicWanted && !playing && running()) startMusic(); }, 300); return; }
    playing = true; step = 0; bar = 0; nextT = ctx.currentTime + 0.08;
    mus.gain.cancelScheduledValues(ctx.currentTime); mus.gain.setTargetAtTime(0.32, ctx.currentTime, 0.4);
    sched(); timer = setInterval(sched, 25);
  }
  function stopMusic(fast) {
    musicWanted = false;
    if (!playing) return;
    playing = false;
    const t = ctx.currentTime; mus.gain.cancelScheduledValues(t); mus.gain.setTargetAtTime(0.0001, t, fast ? 0.08 : 0.35);
    setTimeout(() => { if (!playing) clearInterval(timer); }, fast ? 400 : 1500);
  }

  // --- sons de l'ouverture ---
  function splash(timeline, startedAt = performance.now(), tries = 0) {
    if (!ctx) return;
    if (!running()) { if (tries < 30) setTimeout(() => splash(timeline, startedAt, tries + 1), 50); return; }
    splashBus = ctx.createGain(); splashBus.gain.value = uiOn() ? 0.9 : 0; splashBus.connect(out);
    const t0 = ctx.currentTime - (performance.now() - startedAt) / 1000, d = splashBus;
    const late = (x) => t0 + x < ctx.currentTime - 0.02;
    timeline = { ...timeline, letters: timeline.letters.filter((x) => !late(x)).map((x) => x) };
    if (late(timeline.land)) return;
    const plips = [64, 67, 69, 71, 74, 76, 79];
    const skip = 7 - timeline.letters.length;
    timeline.letters.forEach((lt, j) => {
      const i = j + skip, t = t0 + lt, f = mtof(plips[i]);
      const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'triangle';
      o.frequency.setValueAtTime(f * 0.6, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.04);
      env(g, t, 0.004, 0.26, 0.18); o.connect(g); g.connect(d); g.connect(rev); o.start(t); o.stop(t + 0.25);
      noise(t, 0.02, 'bandpass', 2500, 1.5, 0.05, d);
    });
    const th = t0 + timeline.land;                 // le personnage touche le mot : hit funk + chœur
    kick(th, 0.8, d); crash(th, 0.5, d);
    brass(th, [52, 56, 59, 62, 66], 0.55, d, 0.42);
    bass(th, 28, 0.5, 0.6, d);
    choir(th + 0.03, [64, 68, 71, 76], 2.4, 0.95, d);
    kick(t0 + timeline.hop, 0.5, d);              // petit rebond
    [1318, 1760, 2637].forEach((f, i) => tone(f, f, 0.25, 'sine', 0.05, Math.max(0, timeline.star - (ctx.currentTime - t0)) + i * 0.06, d));
  }
  function fadeSplash() { if (splashBus) splashBus.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.25); }

  const unlock = () => {
    if (!init()) return;
    try { ctx.resume(); } catch {}
    try { const bf = ctx.createBuffer(1, 1, 22050), sc = ctx.createBufferSource(); sc.buffer = bf; sc.connect(ctx.destination); sc.start(0); } catch {}
    if (musicWanted && musOn() && !playing) setTimeout(startMusic, 60);
  };
  ['click', 'touchend', 'keydown'].forEach((ev) => document.addEventListener(ev, unlock, true));
  return { init, unlock, running, play: (k) => { if (uiOn() && init() && KIT[k]) try { KIT[k](); } catch {} }, startMusic, stopMusic, splash, fadeSplash, isMusicOn: musOn };
})();
const UISound = Snd;

// ---------- liaison audio la plus courte possible ----------
// Opus en paquets de 10 ms, sans DTX, et tampon de réception réduit au minimum.
function lowLatencySDP(sdp) {
  const m = sdp.match(/a=rtpmap:(\d+) opus\/48000/i); if (!m) return sdp;
  const pt = m[1];
  sdp = sdp.replace(new RegExp('a=fmtp:' + pt + ' ([^\\r\\n]*)'), (all, p) => {
    const kv = {}; p.split(';').forEach((x) => { const [k, v] = x.trim().split('='); if (k) kv[k] = v; });
    Object.assign(kv, { minptime: '10', useinbandfec: '1', stereo: '0', usedtx: '0', maxaveragebitrate: '96000' });
    return 'a=fmtp:' + pt + ' ' + Object.entries(kv).map(([k, v]) => k + '=' + v).join(';');
  });
  if (!/a=ptime:/.test(sdp)) sdp = sdp.replace(new RegExp('(a=rtpmap:' + pt + ' opus\\/48000[^\\r\\n]*\\r?\\n)'), '$1a=ptime:10\r\n');
  return sdp;
}
function tightenReceivers(pc) {
  try { for (const r of pc.getReceivers()) { if ('jitterBufferTarget' in r) r.jitterBufferTarget = 0; if ('playoutDelayHint' in r) r.playoutDelayHint = 0; } } catch {}
}

// ---------- avatars ----------
const AVATARS = [
  { c: '#ff7a5c', e: 'dot', m: 'o', a: '' }, { c: '#f5b84b', e: 'happy', m: 'smile', a: 'phones' },
  { c: '#7cc6a4', e: 'shades', m: 'grin', a: '' }, { c: '#8aa8ff', e: 'wink', m: 'o', a: 'crown' },
  { c: '#c99cf2', e: 'star', m: 'grin', a: '' }, { c: '#f28fb8', e: 'dot', m: 'smile', a: 'bow' },
  { c: '#5fc4d9', e: 'happy', m: 'o', a: 'cap' }, { c: '#e9e3d6', e: 'shades', m: 'o', a: 'phones' },
  { c: '#ffa36b', e: 'dot', m: 'grin', a: 'crown' }, { c: '#9ad15f', e: 'wink', m: 'smile', a: 'cap' },
  { c: '#b0a4ff', e: 'happy', m: 'grin', a: 'bow' }, { c: '#ff6b8a', e: 'star', m: 'o', a: 'phones' },
];
function avatarSVG(i, cls = 'av') {
  const A = AVATARS[((i | 0) % AVATARS.length + AVATARS.length) % AVATARS.length], k = '#1d1720';
  const eyes = {
    dot: `<circle cx="24" cy="29" r="3.3" fill="${k}"/><circle cx="40" cy="29" r="3.3" fill="${k}"/>`,
    happy: `<path d="M20 30q4-6 8 0M36 30q4-6 8 0" stroke="${k}" stroke-width="3" fill="none" stroke-linecap="round"/>`,
    shades: `<rect x="15" y="24" width="15" height="9" rx="4" fill="${k}"/><rect x="34" y="24" width="15" height="9" rx="4" fill="${k}"/><path d="M30 27h4" stroke="${k}" stroke-width="2.5"/><path d="M18 26.5h5" stroke="#fff" stroke-opacity=".5" stroke-width="1.5" stroke-linecap="round"/>`,
    wink: `<circle cx="24" cy="29" r="3.3" fill="${k}"/><path d="M36 30h8" stroke="${k}" stroke-width="3" stroke-linecap="round"/>`,
    star: `<path d="M24 24l1.6 3.4 3.6.4-2.7 2.4.8 3.6-3.3-1.9-3.3 1.9.8-3.6-2.7-2.4 3.6-.4zM40 24l1.6 3.4 3.6.4-2.7 2.4.8 3.6-3.3-1.9-3.3 1.9.8-3.6-2.7-2.4 3.6-.4z" fill="${k}"/>`,
  }[A.e];
  const mouth = {
    o: `<ellipse cx="32" cy="43" rx="5" ry="6.2" fill="${k}"/><ellipse cx="32" cy="46" rx="3" ry="2" fill="#ff8a8a"/>`,
    smile: `<path d="M24 40q8 9 16 0" stroke="${k}" stroke-width="3" fill="none" stroke-linecap="round"/>`,
    grin: `<path d="M22 39h20q-1.5 11-10 11t-10-11z" fill="${k}"/><path d="M26 46q6 3 12 0" stroke="#ff8a8a" stroke-width="3" fill="none" stroke-linecap="round"/>`,
  }[A.m];
  const acc = {
    '': '',
    phones: `<path d="M10 31a22 22 0 0 1 44 0" stroke="${k}" stroke-width="3.5" fill="none"/><rect x="5" y="28" width="9" height="14" rx="4" fill="${k}"/><rect x="50" y="28" width="9" height="14" rx="4" fill="${k}"/>`,
    crown: `<path d="M20 13l4 7 8-9 8 9 4-7v11H20z" fill="#ffd25e" stroke="${k}" stroke-width="2" stroke-linejoin="round"/>`,
    bow: `<path d="M40 9l9 5-9 5zM58 9l-9 5 9 5z" fill="#ff4f7b" stroke="${k}" stroke-width="2" stroke-linejoin="round"/><circle cx="49" cy="14" r="2.6" fill="${k}"/>`,
    cap: `<path d="M12 22a20 14 0 0 1 40 0z" fill="${k}"/><path d="M40 22h18" stroke="${k}" stroke-width="4" stroke-linecap="round"/>`,
  }[A.a];
  return `<svg class="${cls}" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="34" r="28" fill="${A.c}"/><ellipse cx="25" cy="22" rx="12" ry="7" fill="#fff" fill-opacity=".22"/>${eyes}${mouth}${acc}</svg>`;
}
const RATES = [
  { min: 0.85, l: 'PARFAIT', p: 100, c: 'r4' }, { min: 0.6, l: 'SUPER', p: 70, c: 'r3' },
  { min: 0.35, l: 'BIEN', p: 40, c: 'r2' }, { min: 0.12, l: 'OKAY', p: 15, c: 'r1' },
];
function popOn(el, rate, gain, combo) {
  if (!el) return;
  const p = document.createElement('div');
  p.className = 'pop ' + rate.c;
  p.textContent = rate.l + ' +' + gain + (combo >= 2 ? ' · ×' + (1 + Math.min(combo - 1, 10) * 0.1).toFixed(1).replace('.', ',') : '');
  el.appendChild(p); setTimeout(() => p.remove(), 1700);
}

// ---------- effets voix (partagé hôte / téléphone) ----------
const PRESETS = {
  naturel: { label: 'Naturel', rev: 0.15, dly: 0, tune: 0 },
  studio: { label: 'Studio', rev: 0.25, dly: 0.12, tune: 0.35 },
  autotune: { label: 'Autotune', rev: 0.2, dly: 0.1, tune: 1 },
  salle: { label: 'Grande salle', rev: 0.65, dly: 0.15, tune: 0.2 },
  echo: { label: 'Écho', rev: 0.3, dly: 0.55, tune: 0 },
};
const NOTES = ['Do', 'Do♯', 'Ré', 'Mi♭', 'Mi', 'Fa', 'Fa♯', 'Sol', 'La♭', 'La', 'Si♭', 'Si'];
const DIVS = { '1/4': { l: 'Noire', f: 1 }, '3/16': { l: 'Croche pointée', f: 0.75 }, '1/8': { l: 'Croche', f: 0.5 }, '1/16': { l: 'Double croche', f: 0.25 } };
const defFx = () => ({ v: 2, preset: 'naturel', vol: 1, rev: 0.15, dly: 0, tune: 0, key: 'auto', scale: 'auto', div: '1/8' });
const fmtBpm = (v) => String(v).replace('.', ',');
const keyName = (sk) => sk ? NOTES[sk.k] + (sk.mode === 'maj' ? ' majeur' : ' mineur') : '';
function makeTapper(onBpm) {
  let ts = [];
  return () => {
    const n = performance.now();
    if (ts.length && n - ts[ts.length - 1] > 2000) ts = [];
    ts.push(n); if (ts.length > 8) ts.shift();
    if (ts.length >= 3) { const iv = ts.slice(1).map((t, i) => t - ts[i]).sort((a, b) => a - b); onBpm(60000 / iv[iv.length >> 1]); }
    return ts.length;
  };
}
const KK = { maj: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], min: [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17] };
function estimateKey(h) {
  const mh = h.reduce((a, b) => a + b, 0) / 12;
  let best = null;
  for (const mode of ['maj', 'min']) {
    const P = KK[mode], mp = P.reduce((a, b) => a + b, 0) / 12;
    for (let k = 0; k < 12; k++) {
      let num = 0, da = 0, db = 0;
      for (let i = 0; i < 12; i++) { const a = h[(i + k) % 12] - mh, b = P[i] - mp; num += a * b; da += a * a; db += b * b; }
      const r = num / Math.sqrt(da * db || 1);
      if (!best || r > best.r) best = { k, mode, r };
    }
  }
  return best;
}
function fxPanel(fx, onChange) {
  const el = document.createElement('div');
  el.innerHTML = `
    <div class="presets">${Object.entries(PRESETS).map(([k, p]) => `<button class="chip" data-p="${k}">${p.label}</button>`).join('')}</div>
    <div class="rows">
      <div><label>Volume</label><input type="range" min="0" max="1.6" step="0.01" data-k="vol"></div>
      <div><label>Réverb</label><input type="range" min="0" max="1" step="0.01" data-k="rev"></div>
      <div><label>Écho</label><input type="range" min="0" max="1" step="0.01" data-k="dly"></div>
      <div><label>Autotune</label><input type="range" min="0" max="1" step="0.01" data-k="tune"></div>
      <div><label>Tonalité de l'autotune</label><select data-k="key"><option value="auto">Auto (celle du son)</option>${NOTES.map((n, i) => `<option value="${i}">${n}</option>`).join('')}</select></div>
      <div><label>Gamme</label><select data-k="scale"><option value="auto">Auto (celle du son)</option><option value="chrom">Chromatique (effet robot)</option><option value="maj">Majeure</option><option value="min">Mineure</option></select></div>
      <div><label>Écho calé sur le tempo</label><select data-k="div">${Object.entries(DIVS).map(([k, d]) => `<option value="${k}">${d.l}</option>`).join('')}</select></div>
    </div>
    <div class="small muted" data-info style="margin-top:8px"></div>`;
  const sync = (f) => {
    Object.assign(fx, f);
    el.querySelectorAll('[data-k]').forEach((i) => { i.value = fx[i.dataset.k]; });
    el.querySelectorAll('[data-p]').forEach((b) => b.classList.toggle('on', b.dataset.p === fx.preset));
  };
  el.addEventListener('input', (e) => {
    const k = e.target.dataset.k; if (!k) return;
    const val = e.target.value;
    fx[k] = (k === 'scale' || k === 'div') ? val : k === 'key' ? (val === 'auto' ? 'auto' : +val) : +val;
    if (k === 'rev' || k === 'dly' || k === 'tune') fx.preset = 'perso';
    sync({}); onChange(fx);
  });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-p]'); if (!b) return;
    const p = PRESETS[b.dataset.p];
    sync({ preset: b.dataset.p, rev: p.rev, dly: p.dly, tune: p.tune }); onChange(fx);
  });
  sync({});
  el.sync = sync;
  el.setInfo = (t) => { el.querySelector('[data-info]').textContent = t || ''; };
  return el;
}

// ---------- feuille modale ----------
let closeSheet = null;
function openSheet(title, body, onClose) {
  if (closeSheet) closeSheet();
  const sh = document.createElement('div'); sh.className = 'sheet';
  sh.innerHTML = `<div class="box" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="sh-h"><h2>${esc(title)}</h2><button class="ib" data-close aria-label="Fermer">${IC.x}</button></div></div>`;
  sh.firstChild.appendChild(body);
  $('#sheetRoot').appendChild(sh);
  const close = () => { if (!sh.isConnected) return; sh.remove(); closeSheet = null; document.removeEventListener('keydown', onKey); onClose && onClose(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  sh.addEventListener('click', (e) => { if (e.target === sh || e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  closeSheet = close;
  return close;
}

// =====================================================================
//              OUVERTURE : le logo de Karaokay s'assemble
// =====================================================================
const LOGO = {"mascot": {"x": 277, "y": 7, "w": 412, "h": 274}, "l0": {"x": 7, "y": 245, "w": 287, "h": 205}, "l1": {"x": 284, "y": 284, "w": 119, "h": 127}, "l2": {"x": 396, "y": 284, "w": 116, "h": 122}, "l3": {"x": 505, "y": 286, "w": 117, "h": 119}, "l4": {"x": 616, "y": 276, "w": 120, "h": 138}, "l5": {"x": 729, "y": 295, "w": 112, "h": 118}, "l6": {"x": 750, "y": 302, "w": 187, "h": 186}, "star": {"x": 858, "y": 239, "w": 86, "h": 86}, "_box": {"w": 951, "h": 496}};
function splashIntro(done) {
  const sp = $('#splash'), box = $('#sbox'), B = LOGO._box, tapin = $('#tapin');
  sp.hidden = false;
  const order = ['l0', 'l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'mascot', 'star'];
  let ended = false, started = false;
  const end = () => { if (ended) return; ended = true; Snd.fadeSplash(); sp.classList.add('out'); done(); setTimeout(() => sp.remove(), 800); };
  const start = () => {
    if (started) return; started = true;
    tapin.hidden = true;
    box.innerHTML = order.map((k, i) => {
      const p = LOGO[k], cls = k === 'mascot' ? 'm' : k === 'star' ? 's' : 'l';
      const st = `left:${(p.x / B.w * 100).toFixed(3)}%;top:${(p.y / B.h * 100).toFixed(3)}%;width:${(p.w / B.w * 100).toFixed(3)}%;height:${(p.h / B.h * 100).toFixed(3)}%;-webkit-mask-image:url(icons/logo/${k}.png);mask-image:url(icons/logo/${k}.png);${cls === 'l' ? `animation-delay:${(0.15 + i * 0.09).toFixed(2)}s` : ''}`;
      return `<i class="pc ${cls}" style="${st}"></i>`;
    }).join('');
    Snd.splash({ letters: order.slice(0, 7).map((_, i) => 0.15 + i * 0.09 + 0.385), land: 1.34, hop: 1.74, star: 2.0 });
    setTimeout(() => sp.addEventListener('click', end, { once: true }), 400);
    setTimeout(end, matchMedia('(prefers-reduced-motion: reduce)').matches ? 1200 : 3600);
  };
  // Le son n'est permis qu'après un geste (sur iPhone : au moment où le doigt se relève).
  // L'animation part tout de suite ; le son la rejoint dès que l'audio est débloqué.
  tapin.hidden = false;
  const go = () => { if (started) return; Snd.unlock(); start(); };
  tapin.addEventListener('click', go);
  tapin.addEventListener('touchend', (e) => { e.preventDefault(); go(); });
  addEventListener('keydown', go, { once: true });
}

// =====================================================================
//                          MODE TÉLÉPHONE-MICRO
// =====================================================================
function startMicMode() {
  $('#micApp').hidden = false;
  const codeIn = $('#mCode'), nameIn = $('#mName');
  codeIn.value = MIC_CODE || store.get('lastCode', '');
  nameIn.value = store.get('name', '');
  let av = store.get('av', Math.floor(Math.random() * AVATARS.length));
  const pid = store.get('pid', '') || (() => { const v = 'p' + Math.random().toString(36).slice(2, 10); store.set('pid', v); return v; })();
  const avs = $('#mAvs');
  const paintAvs = () => { avs.innerHTML = AVATARS.map((_, i) => `<button type="button" data-av="${i}" class="${i === av ? 'on' : ''}" aria-label="Avatar ${i + 1}">${avatarSVG(i, '')}</button>`).join(''); };
  paintAvs();
  avs.addEventListener('click', (e) => { const b = e.target.closest('[data-av]'); if (!b) return; av = +b.dataset.av; store.set('av', av); paintAvs(); });
  $('#mBack').addEventListener('click', () => { location.href = location.pathname; });

  const st = $('#mStatus');
  const setStatus = (txt, cls) => { st.className = 'status ' + (cls || ''); st.lastElementChild.textContent = txt; };
  const saved = store.get('micFx', {});
  if (saved.v !== 2) { delete saved.key; delete saved.scale; }
  const fx = Object.assign(defFx(), saved);
  let stream = null, peer = null, conn = null, muted = false, retryT = null, pcm = null, micCtx = null, capNode = null;

  const send = (m) => { try { if (conn && conn.open) conn.send(m); } catch {} };
  const panel = fxPanel(fx, () => { store.set('micFx', fx); send({ t: 'fx', fx }); });
  $('#mFx').append(panel);

  function connect() {
    clearTimeout(retryT);
    if (typeof Peer === 'undefined') { setStatus('Réseau non chargé', 'err'); return; }
    try { peer && peer.destroy(); } catch {}
    const code = codeIn.value.trim().toUpperCase(), hostId = PEER_PREFIX + code;
    setStatus('Connexion…');
    peer = new Peer(undefined, { debug: 0 });
    peer.on('open', () => {
      conn = peer.connect(hostId, { reliable: true });
      conn.on('open', () => {
        setStatus('Connecté', 'ok');
        send({ t: 'hi', pid, name: nameIn.value.trim() || 'Micro', av, fx, muted, sr: micCtx ? micCtx.sampleRate : 48000, direct: !!capNode });
        if (capNode) {
          // voix en direct : paquets de 5 ms sur un canal sans réserve
          pcm = peer.connect(hostId, { reliable: false, serialization: 'raw', label: 'pcm', metadata: { kind: 'pcm' } });
          pcm.on('open', () => setStatus('Connecté · voix en direct', 'ok'));
          pcm.on('close', () => { pcm = null; });
        } else {
          const call = peer.call(hostId, stream, { sdpTransform: lowLatencySDP });
          call.on('close', () => retry('Appel terminé'));
          call.on('error', () => retry('Appel coupé'));
        }
      });
      conn.on('data', onHost);
      conn.on('close', () => retry('Jeu déconnecté'));
      conn.on('error', () => retry('Erreur de liaison'));
    });
    peer.on('error', (e) => {
      if (e.type === 'peer-unavailable') retry('Salle ' + code + ' introuvable…');
      else retry('Réseau : nouvel essai…');
    });
  }
  function retry(msg) { setStatus(msg, 'err'); clearTimeout(retryT); retryT = setTimeout(connect, 3000); }
  function onHost(m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'ping') send({ t: 'pong', ts: m.ts });
    if (m.t === 'line') { $('#mLc').textContent = m.c || '♪'; $('#mLn').textContent = m.n || ''; }
    if (m.t === 'song') { $('#mLc').textContent = m.title ? '♪ ' + m.title : 'En attente du prochain son'; $('#mLn').textContent = ''; }
    if (m.t === 'fx' && m.fx) { panel.sync(m.fx); store.set('micFx', fx); }
    if (m.t === 'meta') { const t = [m.key ? m.key : '', m.bpm ? fmtBpm(m.bpm) + ' BPM' : ''].filter(Boolean).join(' · '); $('#mMeta').textContent = t; panel.setInfo(t ? 'Son en cours : ' + t : ''); }
    if (m.t === 'mute') setMute(!!m.v, false);
    if (m.t === 'score' || m.t === 'rank') {
      $('#mPts').textContent = fmtPts(m.pts || 0);
      $('#mRank').textContent = m.of > 1 ? rankTxt(m.rank) + ' sur ' + m.of : 'seul en scène';
      if (m.t === 'score' && m.r) { const r = RATES.find((x) => x.l === m.r); if (r) popOn($('#mRate'), r, m.g, m.combo); if (navigator.vibrate && r && r.c === 'r4') navigator.vibrate(30); }
    }
    if (m.t === 'kick') { setStatus('Retiré par le jeu', 'err'); clearTimeout(retryT); try { peer.destroy(); } catch {} }
  }
  function setMute(v, notify = true) {
    muted = v;
    stream && stream.getAudioTracks().forEach((t) => (t.enabled = !v));
    $('#mMe').classList.toggle('muted', v); $('#mMeTxt').textContent = v ? 'COUPÉ' : 'EN DIRECT';
    if (notify) send({ t: 'mute', v });
  }
  $('#mMe').addEventListener('click', () => setMute(!muted));
  const tap = makeTapper((bpm) => { send({ t: 'bpm', v: bpm }); $('#mTap').textContent = Math.round(bpm) + ' BPM'; });
  $('#mTap').addEventListener('click', () => { if (tap() < 3) $('#mTap').textContent = 'Encore…'; });

  $('#mGo').addEventListener('click', async () => {
    const code = codeIn.value.trim().toUpperCase();
    if (code.length < 4) { toast('Entre le code affiché sur l’écran du jeu'); codeIn.focus(); return; }
    if (!nameIn.value.trim()) nameIn.value = 'Micro ' + Math.floor(Math.random() * 90 + 10);
    store.set('name', nameIn.value.trim()); store.set('lastCode', code);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast('Micro indisponible : ouvre le site en https'); return; }
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1, latency: 0 } }); }
    catch { toast('Autorise le micro pour chanter'); return; }
    try {
      let ctx; try { ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 0 }); } catch { ctx = new (window.AudioContext || window.webkitAudioContext)(); }
      micCtx = ctx; try { await ctx.resume(); } catch {}
      const msrc = ctx.createMediaStreamSource(stream);
      const an = ctx.createAnalyser(); an.fftSize = 512; msrc.connect(an);
      try {
        await ctx.audioWorklet.addModule('pcm-worklet.js?v=13');
        capNode = new AudioWorkletNode(ctx, 'kk-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
        const sink = ctx.createGain(); sink.gain.value = 0;
        msrc.connect(capNode); capNode.connect(sink); sink.connect(ctx.destination);
        capNode.port.onmessage = (e) => { if (pcm && pcm.open && !muted) { try { pcm.send(e.data); } catch {} } };
      } catch { capNode = null; }
      const buf = new Float32Array(an.fftSize), me = $('#mMe');
      const loop = () => { an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; me.style.setProperty('--lv', (muted ? 0 : clamp(Math.sqrt(s / buf.length) * 5, 0, 1)).toFixed(3)); requestAnimationFrame(loop); };
      loop();
    } catch {}
    $('#mAv').innerHTML = avatarSVG(av, '');
    $('#mStart').hidden = true; $('#mLive').hidden = false;
    awake = true; keepAwake();
    connect();
  });
}

// =====================================================================
//                                 LE JEU
// =====================================================================
function startHost() {
  const home = $('#home'), game = $('#game');
  home.hidden = false;
  splashIntro(() => { home.classList.add('ready'); Snd.startMusic(); });

  // ---------- état ----------
  let cur = null;
  let queue = store.get('queue', []);
  let hist = store.get('hist', []);
  let mode = store.get('mode', 'clip');
  let fsIdx = store.get('fsIdx', 1);
  const SIZES = [3.4, 4.4, 5.6, 7];
  const vbox = $('#vbox');
  vbox.style.setProperty('--fs', SIZES[fsIdx] + 'cqw');
  const players = new Map();      // pid → joueur (remis à zéro à la fermeture)
  let started = false;

  // ---------- navigation ----------
  $('#bPlay').addEventListener('click', async () => {
    home.hidden = true; game.hidden = false; awake = true; keepAwake();
    await ensureAudio(); openRoom();
    if (!started) { started = true; showLobby(true); }
    poke();
  });
  $('#bBeMic').addEventListener('click', () => { location.href = location.pathname + '?mic=' + (store.get('lastCode', '') || ''); });
  $('#bHome').addEventListener('click', () => {
    try { player && player.pauseVideo(); } catch {}
    exitFull(); game.hidden = true; home.hidden = false; Snd.startMusic();
  });
  const fsOK = !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);
  if (!fsOK) $('#bFull').hidden = true;
  const isFs = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  function exitFull() { if (isFs()) (document.exitFullscreen || document.webkitExitFullscreen).call(document); }
  $('#bFull').addEventListener('click', async () => {
    if (isFs()) { exitFull(); return; }
    const el = document.documentElement, rf = el.requestFullscreen || el.webkitRequestFullscreen;
    try { await rf.call(el); try { await screen.orientation.lock('landscape'); } catch {} } catch { toast('Plein écran refusé par le navigateur'); }
  });
  const onFs = () => { $('#bFull').classList.toggle('on', isFs()); Ly.disp = -2; };
  document.addEventListener('fullscreenchange', onFs); document.addEventListener('webkitfullscreenchange', onFs);

  // barres qui s'effacent pendant qu'on chante
  let idleT = null;
  function poke() {
    game.classList.remove('idle'); clearTimeout(idleT);
    idleT = setTimeout(() => {
      if (clock.playing && !drawer.classList.contains('open') && $('#lobby').hidden && $('#results-over').hidden && !closeSheet) game.classList.add('idle');
    }, 3200);
  }
  ['pointermove', 'pointerdown', 'keydown', 'touchstart'].forEach((ev) => game.addEventListener(ev, poke, { passive: true }));

  // ---------- tiroir ----------
  const drawer = $('#drawer');
  const openDrawer = () => { drawer.classList.add('open'); poke(); setTimeout(() => { if (matchMedia('(pointer:fine)').matches) $('#sInput').focus(); }, 300); };
  const closeDrawer = () => drawer.classList.remove('open');
  $('#bSearch').addEventListener('click', () => (drawer.classList.contains('open') ? closeDrawer() : openDrawer()));
  $('#bCloseDrawer').addEventListener('click', closeDrawer);
  $('#bPick').addEventListener('click', openDrawer);

  // ---------- lecteur YouTube ----------
  let player = null, ytReady = false;
  // Horloge fluide : on écoute les messages du lecteur YouTube (heure exacte d'arrivée)
  // et on corrige la vitesse en douceur au lieu de recaler par à-coups.
  const clock = { base: 0, at: performance.now(), playing: false, rate: 1 };
  const now = () => clock.playing ? clock.base + ((performance.now() - clock.at) / 1000) * clock.rate : clock.base;
  const yt = { dur: 0, mainDur: 0, rate: 1, state: -1, ad: false };
  window.onYouTubeIframeAPIReady = () => {
    const pv = { playsinline: 1, rel: 0, modestbranding: 1, fs: 0, iv_load_policy: 3, cc_load_policy: 0, controls: 1 };
    if (/^https?:/.test(location.protocol)) pv.origin = location.origin;
    player = new YT.Player('yt', {
      width: '100%', height: '100%', playerVars: pv,
      events: {
        onReady: () => { ytReady = true; if (cur) player.cueVideoById(cur.id); },
        onStateChange: (e) => { yt.state = e.data; if (e.data === 0 && !yt.ad) songEnded(); syncClock(true); poke(); },
        onError: () => { toast('Cette vidéo refuse la lecture intégrée, on passe à la suivante'); setTimeout(() => next(true), 1200); },
      },
    });
  };
  const yts = document.createElement('script'); yts.src = 'https://www.youtube.com/iframe_api'; document.head.appendChild(yts);

  // Pub YouTube : la vidéo jouée n'a pas la durée du son (plus courte que ses propres paroles, ou différente de la durée connue).
  function isAd(d) {
    if (!cur) return false;
    try { const vd = player && player.getVideoData && player.getVideoData(); if (vd && vd.video_id && vd.video_id !== cur.id) return true; } catch {}
    if (!d) return false;
    if (cur.dur && Math.abs(d - cur.dur) > 3) return true;               // durée connue (recherche) ≠ durée jouée
    if (yt.mainDur && Math.abs(d - yt.mainDur) > 3) return true;         // la durée a changé en cours de route (pub au milieu)
    const L = Ly.lines; return !!(L && L.length && d < 120 && d < L[L.length - 1].t * 0.6);
  }
  function setAd(v) {
    if (yt.ad === v) return;
    yt.ad = v;
    if (v) { clock.playing = false; clock.base = 0; setLyrMsg('Pub YouTube en cours · les paroles démarrent juste après'); clearLine(); Ly.disp = -2; }
    else { setLyrMsg(Ly.lines || !cur ? '' : lmsg.textContent); Ly.disp = -2; resetScoring(); }
  }
  function sample(t, at) {                          // nouvelle position fraîche de la vidéo
    if (!yt.ad && yt.dur && t > 8 && !yt.mainDur) yt.mainDur = yt.dur;
    const playing = yt.state === 1 && !yt.ad;
    if (!playing) { clock.playing = false; clock.base = t; clock.at = at; return; }
    const n = now(), err = t - (clock.base + ((at - clock.at) / 1000) * clock.rate);
    if (!clock.playing || Math.abs(err) > 0.35) { clock.base = t; clock.at = at; clock.rate = yt.rate; }
    else { clock.base = n; clock.at = performance.now(); clock.rate = yt.rate * (1 + clamp(err * 0.7, -0.06, 0.06)); }
    clock.playing = true;
  }
  addEventListener('message', (e) => {
    if (typeof e.data !== 'string' || !/youtube(-nocookie)?\.com$/.test(new URL(e.origin).hostname)) return;
    let d; try { d = JSON.parse(e.data); } catch { return; }
    const info = d && d.info; if (!info || typeof info !== 'object') return;
    const at = performance.now();
    if (typeof info.playbackRate === 'number') yt.rate = info.playbackRate || 1;
    if (typeof info.playerState === 'number') yt.state = info.playerState;
    if (typeof info.duration === 'number' && info.duration > 0) { yt.dur = info.duration; setAd(isAd(yt.dur)); }
    if (typeof info.currentTime === 'number') sample(info.currentTime, at);
  });
  function syncClock(force) {                       // filet de sécurité (si les messages n'arrivent pas)
    if (!player || !ytReady || !player.getCurrentTime) return;
    let t = 0, s = -1, d = 0;
    try { t = player.getCurrentTime() || 0; s = player.getPlayerState(); d = player.getDuration() || 0; } catch { return; }
    yt.state = s; if (d) setAd(isAd(d));
    if (yt.ad || s !== 1) { clock.playing = false; clock.base = yt.ad ? 0 : t; clock.at = performance.now(); return; }
    if (force || !clock.playing || Math.abs(t - now()) > 0.6) { clock.base = t; clock.at = performance.now(); clock.rate = yt.rate; clock.playing = true; }
  }
  setInterval(syncClock, 300);

  // ---------- titres & paroles ----------
  function cleanTitle(t) {
    return String(t || '')
      .replace(/\(.*?\)|\[.*?\]|【.*?】/g, ' ')
      .replace(/\b(official|officiel+e?|music|video|vidéo|clip|lyrics?|lyric video|paroles|audio|hd|hq|4k|mv|visuali[sz]er|karaok[eé]|instrumental|version|remaster(ed)?)\b/gi, ' ')
      .replace(/\b(ft|feat|featuring)\b\.?.*$/i, ' ')
      .replace(/["“”|｜•]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function guessQuery(song) {
    const t = cleanTitle(song.title);
    if (/\s[-–—]\s/.test(t)) return t.replace(/\s[-–—]\s/, ' ');
    const ch = String(song.author || '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').replace(/\bofficial\b/i, '').trim();
    return (ch && !t.toLowerCase().includes(ch.toLowerCase()) ? ch + ' ' : '') + t;
  }
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ');
  function pickBest(list, song, q) {
    const toks = norm(q).split(/\s+/).filter((w) => w.length > 1);
    let best = null, bs = -1e9;
    for (const r of list) {
      if (r.instrumental || (!r.syncedLyrics && !r.plainLyrics)) continue;
      const hay = norm(r.artistName + ' ' + r.trackName);
      let s = (r.syncedLyrics ? 100 : 20) + toks.filter((w) => hay.includes(w)).length * 8;
      if (song.dur && r.duration) s -= Math.min(60, Math.abs(r.duration - song.dur)) * 1.2;
      if (s > bs) { bs = s; best = r; }
    }
    return best;
  }
  const sylCount = (w) => { const m = norm(w).match(/[aeiouy]+/g); return Math.max(1, m ? m.length : 1); };
  function parseLRC(txt) {
    const out = [];
    for (const raw of String(txt).split(/\r?\n/)) {
      const tags = [...raw.matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)];
      if (!tags.length) continue;
      let text = raw.replace(/\[\d+:\d+(?:[.:]\d+)?\]/g, '').trim(), words = null;
      const wt = [...text.matchAll(/<(\d+):(\d+(?:\.\d+)?)>\s*([^<]*)/g)];
      if (wt.length) { words = wt.map((m) => ({ w: m[3].trim(), t: +m[1] * 60 + parseFloat(m[2]) })).filter((x) => x.w); text = words.map((x) => x.w).join(' '); }
      for (const m of tags) out.push({ t: +m[1] * 60 + parseFloat(m[2].replace(':', '.')), text, words: words && words.map((x) => ({ ...x })) });
    }
    out.sort((a, b) => a.t - b.t);
    for (let i = 0; i < out.length; i++) {
      const L = out[i], nxt = out[i + 1] ? out[i + 1].t : L.t + 6, gap = Math.max(0.3, nxt - L.t);
      if (!L.text) { L.words = []; L.end = L.t; continue; }
      if (L.words && L.words.length) {
        L.words.forEach((w, j) => { const e = j + 1 < L.words.length ? L.words[j + 1].t : Math.min(nxt, w.t + 0.7); w.d = Math.max(0.08, e - w.t); });
        const lw = L.words[L.words.length - 1]; L.end = lw.t + lw.d; continue;
      }
      const ws = L.text.split(/\s+/).filter(Boolean), wt2 = ws.map((w) => sylCount(w) + 0.35), tot = wt2.reduce((a, b) => a + b, 0);
      const est = tot * 0.3 + 0.3, dur = Math.max(0.7, gap < est * 1.7 ? gap - Math.min(0.35, gap * 0.12) : est * 1.15);
      let acc = L.t;
      L.words = ws.map((w, j) => { const d = (dur * wt2[j]) / tot, o = { w, t: acc, d }; acc += d; return o; });
      L.end = L.t + dur;
    }
    return out.filter((l) => l.text);
  }

  const Ly = { lines: null, plain: '', disp: -2, spans: [], pos: [], ps: [], fs: 16, cands: [], info: null };
  const lcur = $('#lcur'), ball = $('#ball'), lnext = $('#lnext'), lmsg = $('#lmsg'), dots = $('#dots'), lyrBox = $('#lyr');
  const setLyrMsg = (m) => { lmsg.textContent = m || ''; };
  function resetLyrics() { Ly.lines = null; Ly.plain = ''; Ly.info = null; Ly.cands = []; Ly.disp = -2; clearLine(); lnext.textContent = ''; dots.style.display = 'none'; resetScoring(); renderNow(); }
  function clearLine() { lcur.textContent = ''; lcur.appendChild(ball); ball.classList.remove('on'); Ly.spans = []; Ly.pos = []; }

  async function findLyrics(song, q) {
    setLyrMsg('Recherche des paroles…');
    try {
      const saved = store.get('lyr.' + song.id);
      if (saved && !q) {
        try { const r = await fetchJSON('https://lrclib.net/api/get/' + saved); if (song === cur && r) { applyLyr(song, r); return; } } catch {}
      }
      const query = q || guessQuery(song);
      let list = await fetchJSON('https://lrclib.net/api/search?q=' + encodeURIComponent(query));
      if (!list.length && !q) {
        const alt = cleanTitle(String(song.title).split(/\s[-–—]\s/).pop());
        if (alt && alt !== query) list = await fetchJSON('https://lrclib.net/api/search?q=' + encodeURIComponent(alt));
      }
      if (song !== cur) return;
      Ly.cands = list || [];
      const best = pickBest(Ly.cands, song, query);
      if (best) applyLyr(song, best);
      else { setLyrMsg('Pas de paroles trouvées. Touche « Paroles » pour chercher autrement.'); renderNow(); }
    } catch { if (song === cur) setLyrMsg('Paroles indisponibles pour le moment.'); }
  }
  function applyLyr(song, r) {
    if (song !== cur) return;
    Ly.info = { id: r.id, artist: r.artistName, track: r.trackName, synced: !!r.syncedLyrics };
    Ly.lines = r.syncedLyrics ? parseLRC(r.syncedLyrics) : null;
    Ly.plain = r.plainLyrics || '';
    Ly.disp = -2; clearLine(); resetScoring();
    store.set('lyr.' + song.id, r.id);
    setLyrMsg(Ly.lines ? '' : 'Paroles non synchronisées : pas de points sur ce son.');
    renderNow();
  }
  function applyCustomLRC(txt) {
    const lines = parseLRC(txt);
    if (!lines.length) { toast('Format LRC attendu : [01:23.45] ligne'); return false; }
    Ly.info = { id: null, artist: 'Paroles collées', track: '', synced: true }; Ly.lines = lines; Ly.disp = -2; clearLine(); resetScoring(); setLyrMsg(''); renderNow();
    return true;
  }

  // ---------- rendu des paroles + boule ----------
  function buildLine(d) {
    Ly.disp = d; clearLine();
    const L = Ly.lines[d];
    if (L) for (const w of L.words) { const s = document.createElement('span'); s.className = 'w'; s.textContent = w.w; lcur.appendChild(s); Ly.spans.push(s); }
    measure();
    const n = Ly.lines[d + 1];
    lnext.textContent = n ? n.text : '';
    Ly.ps = Ly.spans.map(() => -1);
    broadcast({ t: 'line', c: L ? L.text : '', n: n ? n.text : '' });
  }
  function measure() {
    Ly.fs = parseFloat(getComputedStyle(lcur).fontSize) || 20;
    Ly.pos = Ly.spans.map((s) => ({ c: s.offsetLeft + s.offsetWidth / 2, top: s.offsetTop + Ly.fs * 0.12 }));
  }
  new ResizeObserver(() => { if (Ly.spans.length) measure(); }).observe(vbox);

  function drawLyrics(lt) {
    const lines = Ly.lines;
    let i = -1;
    for (let k = 0; k < lines.length; k++) { if (lines[k].t <= lt) i = k; else break; }
    let d = i < 0 ? 0 : i;
    if (i >= 0 && lt > lines[i].end + 0.6 && lines[i + 1]) d = i + 1;
    if (i === lines.length - 1 && lt > lines[i].end + 4) { if (Ly.disp !== -1) { Ly.disp = -1; clearLine(); lnext.textContent = ''; broadcast({ t: 'line', c: '♪', n: '' }); } dots.style.display = 'none'; return; }
    if (d !== Ly.disp) buildLine(d);
    const L = lines[d], W = L.words, P = Ly.pos;
    const prevEnd = d > 0 ? lines[d - 1].end : 0, wait = L.t - lt;
    if (wait > 0 && wait <= 3.2 && L.t - prevEnd >= 4) { dots.style.display = 'flex'; [...dots.children].forEach((e, j) => e.classList.toggle('on', j < Math.ceil(wait))); }
    else if (dots.style.display !== 'none') dots.style.display = 'none';
    for (let j = 0; j < W.length; j++) {
      const p = Math.round(clamp((lt - W[j].t) / W[j].d, 0, 1) * 100) / 100;
      if (p !== Ly.ps[j]) { Ly.ps[j] = p; Ly.spans[j].style.setProperty('--p', p); }
    }
    if (!P.length || store.get('ball', true) === false) { ball.classList.remove('on'); return; }
    const bs = Ly.fs * 0.36, H = Ly.fs * 0.7;
    let x, y;
    if (lt < W[0].t) {
      if (W[0].t - lt > 3.2) { ball.classList.remove('on'); return; }
      const u = clamp(1 - (W[0].t - lt) / 0.6, 0, 1), x0 = P[0].c - Ly.fs * 1.1;
      x = x0 + (P[0].c - x0) * u; y = P[0].top - (u > 0 ? H * 4 * u * (1 - u) : 0);
    } else {
      let k = 0; while (k + 1 < W.length && W[k + 1].t <= lt) k++;
      if (k + 1 < W.length) {
        const u = clamp((lt - W[k].t) / (W[k + 1].t - W[k].t), 0, 1), hh = H * clamp((W[k + 1].t - W[k].t) / 0.35, 0.35, 1);
        x = P[k].c + (P[k + 1].c - P[k].c) * u; y = P[k].top + (P[k + 1].top - P[k].top) * u - hh * 4 * u * (1 - u);
      } else {
        const u = clamp((lt - W[k].t) / Math.max(0.2, W[k].d), 0, 1);
        x = P[k].c; y = P[k].top - H * 0.25 * Math.sin(Math.PI * u);
      }
    }
    ball.classList.add('on');
    ball.style.transform = `translate(${x}px,${y - bs}px)`;
  }

  // ---------- points façon Just Dance ----------
  // Un mot compte comme chanté si le micro du joueur capte de la voix pendant que ce mot passe.
  // À la fin de chaque ligne : % de mots chantés → PARFAIT / SUPER / BIEN / OKAY, avec combo.
  const SC = { next: 0, hits: new Map() };
  function resetScoring() { SC.next = 0; SC.hits.clear(); }
  function micActivity() {
    const act = new Set();
    for (const m of room.mics.values()) {
      if (!m.chain) continue;
      const lv = m.chain.level(); m.lv = lv;
      m.floor = m.floor == null ? lv : lv < m.floor ? m.floor * 0.9 + lv * 0.1 : m.floor + (lv - m.floor) * 0.0015;
      const p = players.get(m.pid);
      if (p && p.vuEl) p.vuEl.style.transform = `scaleX(${m.muted ? 0 : clamp(lv * 1.6, 0, 1).toFixed(3)})`;
      if (p && !m.muted && lv > Math.max(0.04, m.floor * 2.4)) act.add(m.pid);
    }
    return act;
  }
  function scoreFrame(lt) {
    const act = micActivity();
    const lines = Ly.lines;
    if (!lines || !lines.length || !clock.playing) return;
    if (SC.next > 0 && lines[SC.next - 1].end + 0.35 > lt + 1.5) { SC.next = lines.findIndex((l) => l.end + 0.35 >= lt); if (SC.next < 0) SC.next = lines.length; SC.hits.clear(); }
    let i = -1;
    for (let k = SC.next; k < lines.length; k++) { if (lines[k].t <= lt) i = k; else break; }
    if (i >= 0 && act.size && lt <= lines[i].end + 0.2) {
      const W = lines[i].words;
      let j = -1;
      for (let k = 0; k < W.length; k++) if (lt >= W[k].t - 0.1 && lt <= W[k].t + W[k].d + 0.2) j = k;
      if (j >= 0) {
        let h = SC.hits.get(i); if (!h) SC.hits.set(i, (h = new Map()));
        for (const pid of act) { let s = h.get(pid); if (!s) h.set(pid, (s = new Set())); s.add(j); }
      }
    }
    let changed = false;
    while (SC.next < lines.length && lines[SC.next].end + 0.35 < lt) {
      if (lt - lines[SC.next].end < 4) changed = evalLine(SC.next) || changed;
      SC.hits.delete(SC.next); SC.next++;
    }
    if (changed) sendRanks();
  }
  function evalLine(k) {
    const h = SC.hits.get(k), n = Ly.lines[k].words.length;
    for (const p of players.values()) {
      const s = h && h.get(p.pid);
      if (!s) { p.combo = 0; continue; }
      const ratio = s.size / n, rate = RATES.find((r) => ratio >= r.min);
      if (!rate) { p.combo = 0; continue; }
      p.combo = rate.p >= 40 ? p.combo + 1 : 0;
      const gain = Math.round(rate.p * (p.combo >= 2 ? 1 + Math.min(p.combo - 1, 10) * 0.1 : 1));
      p.pts += gain; p.songPts += gain;
      popOn(p.el, rate, gain, p.combo);
      sendTo(p, { t: 'score', pts: p.pts, g: gain, r: rate.l, combo: p.combo, ...rankOf(p) });
    }
    return !!h;
  }
  const ranked = () => [...players.values()].sort((a, b) => b.pts - a.pts);
  const rankOf = (p) => { const r = ranked(); return { rank: r.indexOf(p) + 1, of: r.length }; };
  function sendRanks() { for (const p of players.values()) sendTo(p, { t: 'rank', pts: p.pts, ...rankOf(p) }); paintLead(); }
  function sendTo(p, msg) { for (const m of room.mics.values()) if (m.pid === p.pid) { try { m.conn && m.conn.open && m.conn.send(msg); } catch {} } }
  function paintLead() {
    const r = ranked(), top = r[0];
    for (const p of players.values()) p.el && p.el.classList.toggle('lead', !!top && top.pts > 0 && p === top);
  }

  // ---------- tableau des scores ----------
  const board = $('#board');
  function chip(p) {
    const el = document.createElement('div'); el.className = 'pl' + (p.online ? '' : ' off');
    el.innerHTML = `${avatarSVG(p.av)}<div><div class="nm"></div><div class="pt">0</div></div><i class="vu"></i>`;
    el.querySelector('.nm').textContent = p.name;
    return el;
  }
  function renderBoard() {
    board.innerHTML = '';
    if (!players.size) {
      const b = document.createElement('button'); b.className = 'hint fade'; b.innerHTML = IC.plus + '&nbsp;Ajouter des micros'; b.addEventListener('click', () => showLobby()); board.appendChild(b);
    }
    for (const p of players.values()) {
      const el = chip(p); p.el = el; p.ptEl = el.querySelector('.pt'); p.vuEl = el.querySelector('.vu'); p.ptEl.textContent = fmtPts(p.shown);
      el.addEventListener('click', () => playerSheet(p));
      board.appendChild(el);
    }
    paintLead(); renderJoined();
  }
  function renderJoined() {
    const box = $('#joined'); box.innerHTML = '';
    if (!players.size) { box.innerHTML = '<span class="muted">En attente des joueurs…</span>'; return; }
    for (const p of players.values()) { const el = chip(p); const mm = [...room.mics.values()].find((x) => x.pid === p.pid); el.querySelector('.pt').textContent = p.online ? (mm && mm.wired ? 'câble' : mm && mm.lat ? '≈ ' + mm.lat + ' ms' : 'prêt') : 'hors ligne'; el.addEventListener('click', () => playerSheet(p)); box.appendChild(el); }
  }
  function animatePoints() {
    for (const p of players.values()) {
      if (Math.abs(p.pts - p.shown) < 0.5) { if (p.shown !== p.pts) { p.shown = p.pts; p.ptEl && (p.ptEl.textContent = fmtPts(p.pts)); } continue; }
      p.shown += (p.pts - p.shown) * 0.12; p.ptEl && (p.ptEl.textContent = fmtPts(p.shown));
    }
  }
  function playerSheet(p) {
    const ms = [...room.mics.values()].filter((m) => m.pid === p.pid), m = ms[0];
    const el = document.createElement('div');
    el.innerHTML = `<div style="display:flex;align-items:center;gap:14px;margin-bottom:6px">${avatarSVG(p.av).replace('class="av"', 'style="width:56px;height:56px"')}<div><b style="font-size:18px"></b><div class="muted small">${fmtPts(p.pts)} points · ${p.online ? 'connecté' + (m && m.lat ? ' · retard de la voix ≈ ' + m.lat + ' ms' : '') : 'hors ligne'}</div>${m && m.parts ? `<div class="muted small">Voix en direct · wifi ${m.parts.net} ms · réserve ${m.parts.buf} ms · sortie audio de cet appareil ${m.parts.out} ms · micro du téléphone ≈ ${m.parts.cap} ms</div>` : m && m.call ? '<div class="muted small">Liaison classique (le téléphone ne gère pas la voix en direct)</div>' : ''}</div></div>`;
    el.querySelector('b').textContent = p.name;
    if (m) {
      const panel = fxPanel(m.fx, () => { m.chain && m.chain.set(m.fx, m.muted); try { m.conn && m.conn.open && m.conn.send({ t: 'fx', fx: m.fx }); } catch {} });
      panel.setInfo(metaInfo()); m.panel = panel; el.appendChild(panel);
    }
    const act = document.createElement('div'); act.className = 'pact';
    act.innerHTML = `${m ? `<button class="btn" data-mute>${m.muted ? 'Rallumer le micro' : 'Couper le micro'}</button><button class="btn" data-kick>Retirer</button>` : ''}<button class="btn" data-reset>Remettre ses points à 0</button>`;
    el.appendChild(act);
    act.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-mute') && m) { m.muted = !m.muted; m.chain && m.chain.set(m.fx, m.muted); try { m.conn && m.conn.send({ t: 'mute', v: m.muted }); } catch {} b.textContent = m.muted ? 'Rallumer le micro' : 'Couper le micro'; }
      if (b.hasAttribute('data-kick') && m) { try { m.conn && m.conn.send({ t: 'kick' }); } catch {} setTimeout(() => { removeMic(m.id); players.delete(p.pid); renderBoard(); }, 150); closeSheet && closeSheet(); }
      if (b.hasAttribute('data-reset')) { p.pts = 0; p.songPts = 0; p.combo = 0; sendRanks(); renderJoined(); toast('Points remis à zéro'); }
    });
    openSheet(p.name, el, () => { if (m) m.panel = null; });
  }

  // ---------- boucle d'animation ----------
  function frame() {
    requestAnimationFrame(frame);
    if (game.hidden) return;
    animatePoints();
    const lt = cur ? now() - (cur.offset || 0) : 0;
    if (room.mics.size) { if (cur && Ly.lines && !yt.ad) scoreFrame(lt); else micActivity(); }
    if (yt.ad) return;
    if (!cur || !Ly.lines || !Ly.lines.length || lyrBox.classList.contains('hide')) { if (dots.style.display !== 'none') dots.style.display = 'none'; return; }
    drawLyrics(lt);
  }
  requestAnimationFrame(frame);

  // ---------- lecture / file ----------
  function renderNow() {
    $('#empty').hidden = !!cur; $('#hudBot').hidden = !cur;
    $('#nowTitle').textContent = cur ? (cur.title || 'Chargement…') : '';
    const src = $('#nowSrc');
    if (!cur) src.textContent = '';
    else if (Ly.info) src.textContent = `Paroles : ${Ly.info.artist}${Ly.info.track ? ' – ' + Ly.info.track : ''}${Ly.info.synced ? '' : ' (non synchronisées)'}`;
    else src.textContent = lmsg.textContent || 'Recherche des paroles…';
    $('#offV').textContent = fmtOff(cur ? cur.offset || 0 : 0);
  }
  function play(song) {
    Snd.stopMusic();
    cur = { ...song, offset: store.get('off2.' + song.id, 0) };
    for (const p of players.values()) { p.songPts = 0; p.combo = 0; }
    hideResults();
    resetLyrics();
    yt.ad = false; yt.dur = 0; yt.mainDur = cur.dur || 0; clock.playing = false; clock.base = 0;
    if (player && ytReady) player.loadVideoById(cur.id);
    hist = [{ id: song.id, title: song.title, author: song.author, dur: song.dur }, ...hist.filter((h) => h.id !== song.id)].slice(0, 40);
    store.set('hist', hist); renderLists(); renderNow();
    broadcast({ t: 'song', title: song.title || '' });
    songMeta(song.id);
    closeDrawer(); $('#lobby').hidden = true; poke();
    if (!song.title) waitMeta(cur); else findLyrics(cur);
  }
  function waitMeta(song, n = 0) {
    if (song !== cur) return;
    let vd = null; try { vd = player && player.getVideoData && player.getVideoData(); } catch {}
    if (vd && vd.title) {
      song.title = vd.title; song.author = vd.author || '';

      hist = hist.map((h) => (h.id === song.id ? { ...h, title: song.title, author: song.author } : h)); store.set('hist', hist); renderLists();
      renderNow(); broadcast({ t: 'song', title: song.title }); findLyrics(song); return;
    }
    if (n < 30) setTimeout(() => waitMeta(song, n + 1), 400);
    else { song.title = 'Vidéo YouTube'; renderNow(); setLyrMsg('Titre inconnu : touche « Paroles » pour chercher les paroles.'); }
  }
  function next(auto) {
    hideResults();
    if (queue.length) { const s = queue.shift(); store.set('queue', queue); play(s); }
    else if (!auto) { toast('La file d’attente est vide'); openDrawer(); }
    else { broadcast({ t: 'song', title: '' }); openDrawer(); Snd.startMusic(); }
  }
  function addQueue(song) {
    if (!cur) { play(song); return; }
    queue.push(song); store.set('queue', queue); renderLists(); toast('Ajouté à la file : ' + (song.title || 'vidéo'));
  }
  // fin du son : podium
  let resT = null;
  function songEnded() {
    const ps = [...players.values()].filter((p) => p.songPts > 0).sort((a, b) => b.songPts - a.songPts);
    if (!ps.length) { next(true); return; }
    $('#rTitle').textContent = ps.length > 1 ? ps[0].name + ' remporte ce son' : 'Bien joué ' + ps[0].name;
    $('#rSub').textContent = cur && cur.title ? cur.title : '';
    $('#resList').innerHTML = ps.map((p, i) => `<div class="rrow${i === 0 ? ' first' : ''}" style="animation-delay:${i * 90}ms"><div class="rk">${i + 1}</div>${avatarSVG(p.av)}<div><b>${esc(p.name)}</b><div class="muted small">${fmtPts(p.pts)} pts au total</div></div><div class="sp">+${fmtPts(p.songPts)}<small>ce son</small></div></div>`).join('');
    $('#results-over').hidden = false; game.classList.remove('idle'); UISound.play('star'); Snd.startMusic();
    let n = 12; const tick = () => { $('#rCount').textContent = queue.length ? `Son suivant dans ${n} s` : ''; if (n-- <= 0) { next(true); return; } resT = setTimeout(tick, 1000); };
    clearTimeout(resT); tick();
  }
  function hideResults() { clearTimeout(resT); $('#results-over').hidden = true; }
  $('#bResNext').addEventListener('click', () => next(false));

  function renderLists() {
    $('#queue').innerHTML = queue.map((s, i) => `<li data-i="${i}"><span class="n">${i + 1}</span><div><div class="t">${esc(s.title || 'Vidéo YouTube')}</div><div class="a">${esc(s.author || '')}</div></div><div>${i ? `<button data-up="${i}" aria-label="Monter">${IC.up}</button>` : ''}<button data-del="${i}" aria-label="Retirer">${IC.x}</button></div></li>`).join('');
    $('#qCount').textContent = queue.length ? '· ' + queue.length : '';
    $('#hist').innerHTML = hist.slice(0, 15).map((s, i) => `<li data-h="${i}"><span class="n">${IC.play.replace('class="i"', 'class="i" style="width:15px;height:15px"')}</span><div><div class="t">${esc(s.title || 'Vidéo YouTube')}</div><div class="a">${esc(s.author || '')}</div></div><div><button data-hq="${i}" aria-label="Ajouter à la file">${IC.plus}</button></div></li>`).join('');
  }
  $('#queue').addEventListener('click', (e) => {
    const b = e.target.closest('button'), li = e.target.closest('li'); if (!li) return;
    if (!b) { const [s] = queue.splice(+li.dataset.i, 1); store.set('queue', queue); play(s); return; }
    if (b.dataset.del) queue.splice(+b.dataset.del, 1);
    if (b.dataset.up) { const i = +b.dataset.up; [queue[i - 1], queue[i]] = [queue[i], queue[i - 1]]; }
    store.set('queue', queue); renderLists();
  });
  $('#hist').addEventListener('click', (e) => {
    const b = e.target.closest('button'), li = e.target.closest('li'); if (!li) return;
    const s = hist[+li.dataset.h]; if (!s) return;
    if (b) addQueue({ ...s }); else play({ ...s });
  });
  renderLists();

  // ---------- recherche ----------
  const results = $('#results');
  const ytId = (s) => { const m = String(s).match(/(?:youtu\.be\/|[?&]v=|shorts\/|embed\/|live\/)([\w-]{11})/); return m ? m[1] : null; };
  const isoDur = (s) => { const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(s || ''); return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0; };
  const MODE_SUFFIX = { clip: '', karaoke: ' karaoke instrumental', audio: ' audio' };
  async function searchVideos(q) {
    const key = store.get('ytkey', ''), qq = q + MODE_SUFFIX[mode];
    if (key) {
      const s = await fetchJSON(`https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=15&q=${encodeURIComponent(qq)}&key=${encodeURIComponent(key)}`);
      const items = (s.items || []).map((it) => ({ id: it.id.videoId, title: decodeEnt(it.snippet.title), author: decodeEnt(it.snippet.channelTitle), dur: 0 }));
      try {
        const v = await fetchJSON(`https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${items.map((i) => i.id).join(',')}&key=${encodeURIComponent(key)}`);
        const map = Object.fromEntries((v.items || []).map((x) => [x.id, isoDur(x.contentDetails.duration)]));
        items.forEach((i) => (i.dur = map[i.id] || 0));
      } catch {}
      return items;
    }
    for (const h of ['https://inv.nadeko.net', 'https://invidious.nerdvpn.de', 'https://yewtu.be']) {
      try { const r = await fetchJSON(`${h}/api/v1/search?q=${encodeURIComponent(qq)}&type=video`, 6000); const items = r.filter((x) => x.videoId).map((x) => ({ id: x.videoId, title: x.title, author: x.author, dur: x.lengthSeconds || 0 })); if (items.length) return items; } catch {}
    }
    for (const h of ['https://pipedapi.kavin.rocks', 'https://pipedapi.adminforge.de']) {
      try { const r = await fetchJSON(`${h}/search?q=${encodeURIComponent(qq)}&filter=videos`, 6000); const items = (r.items || []).filter((x) => x.url).map((x) => ({ id: (x.url.match(/v=([\w-]{11})/) || [])[1], title: x.title, author: x.uploaderName, dur: x.duration || 0 })).filter((x) => x.id); if (items.length) return items; } catch {}
    }
    throw new Error('nokey');
  }
  function renderResults(items) {
    results.innerHTML = items.map((v, i) => `<div class="it"><div class="th"><img loading="lazy" alt="" src="https://i.ytimg.com/vi/${esc(v.id)}/mqdefault.jpg">${v.dur ? `<span>${fmtDur(v.dur)}</span>` : ''}</div><div><div class="tt">${esc(v.title)}</div><div class="au">${esc(v.author)}</div><div class="ac"><button class="go" data-go="${i}">Chanter</button><button data-add="${i}">+ File</button></div></div></div>`).join('');
    results._items = items;
  }
  results.addEventListener('click', (e) => {
    if (e.target.closest('[data-open-settings]')) { openSettings(); return; }
    const b = e.target.closest('button'); if (!b || !results._items) return;
    const v = results._items[+(b.dataset.go ?? b.dataset.add)]; if (!v) return;
    if (b.dataset.go !== undefined) play({ ...v }); else addQueue({ ...v });
  });
  $('#sForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = $('#sInput').value.trim(); if (!q) return;
    const id = ytId(q);
    if (id) { const v = { id, title: '', author: '', dur: 0 }; $('#sInput').value = ''; if (cur) addQueue(v); else play(v); return; }
    results.innerHTML = '<div class="note">Recherche…</div>';
    try { const items = await searchVideos(q); items.length ? renderResults(items) : (results.innerHTML = '<div class="note">Aucun résultat.</div>'); }
    catch (err) {
      results.innerHTML = err.message === 'nokey'
        ? `<div class="note"><b>Ajoute ta clé YouTube gratuite</b> pour chercher dans tout YouTube (2 minutes, une seule fois). En attendant, colle un lien YouTube.<div style="margin-top:12px"><button class="btn pri" data-open-settings>Ajouter ma clé</button></div></div>`
        : `<div class="note">La recherche a échoué (${esc(err.message)}). Vérifie ta clé YouTube, ou colle un lien.<div style="margin-top:12px"><button class="btn" data-open-settings>Réglages</button></div></div>`;
    }
  });
  const seg = $('#modeSeg');
  const paintSeg = () => seg.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.dataset.mode === mode));
  seg.addEventListener('click', (e) => { const c = e.target.closest('[data-mode]'); if (!c) return; mode = c.dataset.mode; store.set('mode', mode); paintSeg(); if ($('#sInput').value.trim()) $('#sForm').requestSubmit(); });
  paintSeg();

  // ---------- contrôles ----------
  const setOffset = (v) => { if (!cur) return; cur.offset = Math.round(v * 10) / 10; store.set('off2.' + cur.id, cur.offset); Ly.disp = -2; renderNow(); };
  $('#offM').addEventListener('click', () => setOffset((cur?.offset || 0) - 0.2));
  $('#offP').addEventListener('click', () => setOffset((cur?.offset || 0) + 0.2));
  $('#offV').addEventListener('click', () => { setOffset(0); toast('Décalage remis à zéro'); });
  $('#bSync').addEventListener('click', () => {
    if (!cur || !Ly.lines) { toast('Lance un son avec des paroles synchronisées'); return; }
    if (yt.ad) { toast('Attends la fin de la pub pour caler les paroles'); return; }
    const L = Ly.lines[Math.max(0, Ly.disp)]; if (!L) return;
    setOffset(now() - L.t); toast('Paroles calées');
  });
  $('#bSize').addEventListener('click', () => { fsIdx = (fsIdx + 1) % SIZES.length; store.set('fsIdx', fsIdx); vbox.style.setProperty('--fs', SIZES[fsIdx] + 'cqw'); requestAnimationFrame(measure); });
  $('#bNext').addEventListener('click', () => next(false));
  document.addEventListener('keydown', (e) => {
    if (game.hidden || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    if ((e.key === 't' || e.key === 'T') && cur) { e.preventDefault(); hostTap(); }
    if (e.key === 'f' || e.key === 'F') $('#bFull').click();
    if (e.key === '/') { e.preventDefault(); openDrawer(); }
  });

  // ---------- feuille tempo & tonalité ----------
  $('#bTempo').addEventListener('click', () => {
    if (!cur) return;
    const el = document.createElement('div');
    const keyOpts = ['<option value="auto">Auto : détectée en chantant</option>']
      .concat(['maj', 'min'].flatMap((md) => NOTES.map((n, k) => `<option value="${k}:${md}">${n} ${md === 'maj' ? 'majeur' : 'mineur'}</option>`))).join('');
    el.innerHTML = `
      <div class="two">
        <div class="box2"><h3>Tempo</h3><div class="big" data-bpm>—</div>
          <div class="muted small" style="margin-top:6px">Tape en rythme, 4 fois ou plus. Touche T sur ordinateur.</div>
          <button class="btn acc tapbtn" data-tap>TAP</button>
          <div class="seg"><button class="chip" data-b="-1">−1</button><button class="chip" data-b="+1">+1</button><button class="chip" data-b="/2">÷2</button><button class="chip" data-b="*2">×2</button><button class="chip" data-b="0">Effacer</button></div></div>
        <div class="box2"><h3>Tonalité</h3><div class="big" data-key style="font-size:clamp(24px,6vw,32px)">—</div>
          <div class="muted small" data-ksrc style="margin:6px 0 12px"></div>
          <select data-ksel aria-label="Tonalité du son">${keyOpts}</select>
          <div class="muted small" style="margin-top:10px">L'autotune des micros sur « Auto » suit cette tonalité ; leur écho suit le tempo.</div></div>
      </div>
      <p class="muted small">Mémorisés pour ce clip. Majeur et mineur relatifs (La mineur / Do majeur) ont les mêmes notes : l'autotune reste juste.</p>`;
    tempoView = () => {
      el.querySelector('[data-bpm]').textContent = song.bpm ? fmtBpm(song.bpm) : '—';
      el.querySelector('[data-key]').textContent = song.key ? keyName(song.key) : 'En écoute…';
      const tot = song.hist.reduce((a, b) => a + b, 0);
      el.querySelector('[data-ksrc]').textContent = song.keyManual ? 'Choisie à la main' : song.key ? 'Détectée à partir des voix' : (tot ? 'Analyse des voix…' : 'Chantez quelques phrases');
      el.querySelector('[data-ksel]').value = song.keyManual && song.key ? song.key.k + ':' + song.key.mode : 'auto';
    };
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-tap')) { if (hostTap() < 3) el.querySelector('[data-bpm]').textContent = '…'; }
      const op = b.dataset.b;
      if (op) setBpm(op === '0' ? 0 : op === '/2' ? song.bpm / 2 : op === '*2' ? song.bpm * 2 : song.bpm + (+op));
    });
    el.addEventListener('change', (e) => { if (e.target.hasAttribute('data-ksel')) setSongKey(e.target.value); });
    tempoView();
    openSheet('Tempo & tonalité', el, () => { tempoView = null; });
  });

  // ---------- feuille paroles ----------
  $('#bLyrics').addEventListener('click', () => {
    const el = document.createElement('div');
    const q0 = cur ? guessQuery(cur) : '';
    el.innerHTML = `
      <div class="seg" style="margin:0 0 14px"><button class="chip ${lyrBox.classList.contains('hide') ? '' : 'on'}" data-vis>Paroles sur le clip</button><button class="chip ${store.get('ball', true) ? 'on' : ''}" data-ball>Boule</button></div>
      <form class="sform" data-lq><input type="search" value="${esc(q0)}" placeholder="Artiste titre" aria-label="Chercher des paroles"><button class="btn pri">Chercher</button></form>
      <div class="lyrlist" data-list></div>
      ${Ly.plain && !Ly.lines ? `<div class="field"><label>Paroles (non synchronisées)</label><textarea readonly>${esc(Ly.plain)}</textarea></div>` : ''}
      <details style="margin-top:14px"><summary class="small" style="cursor:pointer;font-weight:600">Coller mes propres paroles synchronisées (.lrc)</summary>
        <div class="field"><textarea data-lrc placeholder="[00:12.30] Première ligne&#10;[00:15.80] Deuxième ligne"></textarea><button class="btn" data-apply>Utiliser ces paroles</button></div></details>
      <p class="muted small">Paroles en avance ou en retard ? « Caler » pile quand la ligne affichée commence. C'est mémorisé pour ce clip.</p>`;
    const list = el.querySelector('[data-list]');
    const paint = (arr) => {
      list.innerHTML = arr.length ? arr.slice(0, 20).map((r, i) => `<button data-i="${i}" class="${Ly.info && Ly.info.id === r.id ? 'on' : ''}">${esc(r.artistName)} – ${esc(r.trackName)}<small>${r.syncedLyrics ? 'Synchronisées' : r.plainLyrics ? 'Texte seul' : 'Instrumental'} · ${fmtDur(r.duration)}${r.albumName ? ' · ' + esc(r.albumName) : ''}</small></button>`).join('') : '<div class="note">Aucun résultat pour l’instant.</div>';
      list._arr = arr;
    };
    paint(Ly.cands);
    el.addEventListener('submit', async (e) => {
      e.preventDefault(); const q = e.target.querySelector('input').value.trim(); if (!q) return;
      list.innerHTML = '<div class="note">Recherche…</div>';
      try { const arr = await fetchJSON('https://lrclib.net/api/search?q=' + encodeURIComponent(q)); Ly.cands = arr; paint(arr); } catch { list.innerHTML = '<div class="note">LRCLIB ne répond pas.</div>'; }
    });
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.i !== undefined) { if (!cur) return; applyLyr(cur, list._arr[+b.dataset.i]); paint(list._arr); toast('Paroles changées'); }
      if (b.hasAttribute('data-vis')) { lyrBox.classList.toggle('hide'); b.classList.toggle('on', !lyrBox.classList.contains('hide')); }
      if (b.hasAttribute('data-ball')) { const v = !store.get('ball', true); store.set('ball', v); b.classList.toggle('on', v); }
      if (b.hasAttribute('data-apply')) { if (!cur) return; if (applyCustomLRC(el.querySelector('[data-lrc]').value)) closeSheet && closeSheet(); }
    });
    openSheet('Paroles', el);
  });

  // ---------- réglages ----------
  function openSettings() {
    const el = document.createElement('div');
    el.innerHTML = `
      <div class="field" style="margin-top:0"><label for="kIn">Clé API YouTube (gratuite)</label>
        <div class="sform"><input type="password" id="kIn" placeholder="AIza…" value="${esc(store.get('ytkey', ''))}" autocomplete="off"><button class="btn pri" data-save>OK</button></div>
        <div class="muted small">Elle reste sur cet appareil et sert uniquement à chercher dans YouTube.</div></div>
      <div class="note"><b>Obtenir ta clé en 2 minutes</b>
        <ol class="how">
          <li>Va sur <a href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noopener">console.cloud.google.com</a> et crée un projet.</li>
          <li>Active « YouTube Data API v3 ».</li>
          <li>« Identifiants » → « Créer des identifiants » → « Clé API ».</li>
          <li>Colle-la ici. Conseil : restreins-la à l'adresse de ton site.</li>
        </ol>Environ 100 recherches gratuites par jour.</div>
      <div class="field"><label>Données de cet appareil</label><div class="seg" style="margin:0"><button class="chip" data-clear="hist">Vider l'historique</button><button class="chip" data-clear="queue">Vider la file</button><button class="chip" data-clear="pts">Points de tous à 0</button></div></div>
      <div class="field"><label>Ambiance sonore</label><div class="seg" style="margin:0"><button class="chip ${store.get('uisnd', true) !== false ? 'on' : ''}" data-snd>Sons des boutons</button><button class="chip ${store.get('music', true) !== false ? 'on' : ''}" data-mus>Musique des menus</button></div></div>
      <p class="muted small">Karaokay · concept imaginé et créé par Lenny Vaccaro, 1er décembre 2026. © 2026 Lenny Vaccaro, tous droits réservés.</p>`;
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-save')) { store.set('ytkey', el.querySelector('#kIn').value.trim()); toast('Clé enregistrée'); closeSheet && closeSheet(); openDrawer(); if ($('#sInput').value.trim()) $('#sForm').requestSubmit(); }
      if (b.dataset.clear === 'hist') { hist = []; store.set('hist', hist); renderLists(); toast('Historique vidé'); }
      if (b.dataset.clear === 'queue') { queue = []; store.set('queue', queue); renderLists(); toast('File vidée'); }
      if (b.hasAttribute('data-snd')) { const v = store.get('uisnd', true) === false; store.set('uisnd', v); b.classList.toggle('on', v); }
      if (b.hasAttribute('data-mus')) { const v = store.get('music', true) === false; store.set('music', v); b.classList.toggle('on', v); if (v && !cur) Snd.startMusic(); else Snd.stopMusic(true); }
      if (b.dataset.clear === 'pts') { for (const p of players.values()) { p.pts = 0; p.songPts = 0; p.combo = 0; } sendRanks(); toast('Tous les points sont à 0'); }
    });
    openSheet('Réglages', el);
  }
  $('#bSettings').addEventListener('click', openSettings);

  // =================== salle des micros (WebRTC) ===================
  const room = { peer: null, code: null, ctx: null, bus: null, master: null, rev: null, worklet: false, mics: new Map(), retry: null };

  function softClip(ctx, knee) {
    const ws = ctx.createWaveShaper(), n = 2048, c = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1, ax = Math.abs(x); c[i] = ax <= knee ? x : Math.sign(x) * (knee + (1 - knee) * Math.tanh((ax - knee) / (1 - knee))); }
    ws.curve = c; ws.oversample = 'none'; return ws;
  }
  async function ensureAudio() {
    if (room.ctx) { if (room.ctx.state === 'suspended') try { await room.ctx.resume(); } catch {} return room.ctx; }
    let ctx; try { ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 0 }); } catch { ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' }); }
    room.ctx = ctx;
    room.bus = ctx.createGain();
    room.master = ctx.createGain(); room.master.gain.value = store.get('voiceVol', 1);
    const lim = softClip(ctx, 0.9);
    room.bus.connect(room.master); room.master.connect(lim); lim.connect(ctx.destination);
    const len = Math.floor(ctx.sampleRate * 2.6), ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) { const t = i / ctx.sampleRate; d[i] = t < 0.018 ? 0 : (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2) * Math.exp(-t * 1.1); } }
    room.rev = ctx.createConvolver(); room.rev.buffer = ir;
    const revOut = ctx.createGain(); revOut.gain.value = 0.85; room.rev.connect(revOut); revOut.connect(room.master);
    try { await ctx.audioWorklet.addModule('autotune-worklet.js?v=13'); room.worklet = true; } catch { room.worklet = false; }
    try { await ctx.audioWorklet.addModule('pcm-worklet.js?v=13'); room.pcmOK = true; } catch { room.pcmOK = false; }
    if (ctx.state === 'suspended') try { await ctx.resume(); } catch {}
    return ctx;
  }
  document.addEventListener('pointerdown', () => { if (room.ctx && room.ctx.state === 'suspended') room.ctx.resume().catch(() => {}); }, true);

  function makeChain(src, mic) {
    const ctx = room.ctx;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 100; hp.Q.value = 0.7;
    const pres = ctx.createBiquadFilter(); pres.type = 'peaking'; pres.frequency.value = 3800; pres.gain.value = 3; pres.Q.value = 0.9;
    let tune = null;
    if (room.worklet) { try { tune = new AudioWorkletNode(ctx, 'mo-autotune', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] }); } catch { tune = null; } }
    const comp = softClip(ctx, 0.7);                         // compression douce instantanée (aucun retard)
    const vol = ctx.createGain(), an = ctx.createAnalyser(); an.fftSize = 512;
    const revSend = ctx.createGain(), delSend = ctx.createGain(), dly = ctx.createDelay(1.5), fb = ctx.createGain(), dlp = ctx.createBiquadFilter();
    dly.delayTime.value = 0.34; dlp.type = 'lowpass'; dlp.frequency.value = 3200;
    src.connect(hp); hp.connect(pres);
    hp.connect(an);                                           // mesure avant effets (pour les points)
    if (tune) {
      pres.connect(tune); tune.connect(comp);
      tune.port.onmessage = (e) => { if (e.data && e.data.t === 'pc' && !(mic && mic.muted)) learnKey(e.data.h); };
    } else pres.connect(comp);
    comp.connect(vol); vol.connect(room.bus);
    vol.connect(revSend); revSend.connect(room.rev);
    vol.connect(delSend); delSend.connect(dly); dly.connect(dlp); dlp.connect(fb); fb.connect(dly); dlp.connect(room.bus);
    const buf = new Float32Array(an.fftSize);
    return {
      set(fx, muted) {
        const t = ctx.currentTime;
        vol.gain.setTargetAtTime(muted ? 0 : fx.vol * 1.4, t, 0.03);
        revSend.gain.setTargetAtTime(fx.rev * 0.9, t, 0.05);
        delSend.gain.setTargetAtTime(fx.dly * 0.6, t, 0.05);
        fb.gain.setTargetAtTime(0.22 + fx.dly * 0.33, t, 0.05);
        const beat = song.bpm ? 60 / song.bpm : 0;
        dly.delayTime.setTargetAtTime(beat ? Math.min(1.45, beat * (DIVS[fx.div] || DIVS['1/8']).f) : 0.34, t, 0.08);
        const sk = song.key;
        const key = fx.key === 'auto' ? (sk ? sk.k : 0) : +fx.key;
        const scale = fx.scale === 'auto' ? (sk ? sk.mode : 'chrom') : fx.scale;
        if (tune) tune.port.postMessage({ strength: fx.tune, key, scale, learn: !song.keyManual });
      },
      level() { an.getFloatTimeDomainData(buf); let s = 0; for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i]; return clamp(Math.sqrt(s / buf.length) * 4.5, 0, 1); },
      stop() { try { src.disconnect(); vol.disconnect(); dlp.disconnect(); fb.disconnect(); } catch {} },
    };
  }

  // ---------- tonalité & tempo du son en cours ----------
  const song = { id: null, key: null, keyManual: false, bpm: 0, hist: new Array(12).fill(0), score: 0 };
  function songMeta(id) {
    song.id = id; song.hist = new Array(12).fill(0); song.score = 0;
    const k = store.get('key.' + id, null);
    song.key = k ? { k: k.k, mode: k.mode } : null; song.keyManual = !!(k && k.manual);
    song.bpm = store.get('bpm.' + id, 0);
    metaChanged();
  }
  function learnKey(h) {
    if (!song.id || song.keyManual) return;
    for (let i = 0; i < 12; i++) song.hist[i] += h[i];
    const total = song.hist.reduce((a, b) => a + b, 0);
    if (total < 350) return;
    const e = estimateKey(song.hist);
    if (!e || e.r < 0.45) return;
    if (song.key && song.key.k === e.k && song.key.mode === e.mode) { song.score = e.r; return; }
    if (song.key && song.score && e.r < song.score + (total < 3000 ? 0.05 : 0.02)) return;
    song.key = { k: e.k, mode: e.mode }; song.score = e.r;
    store.set('key.' + song.id, { k: e.k, mode: e.mode });
    metaChanged();
  }
  function setSongKey(v) {
    if (!song.id) return;
    if (v === 'auto') { song.keyManual = false; song.key = null; song.hist = new Array(12).fill(0); song.score = 0; store.set('key.' + song.id, null); }
    else { const [k, md] = v.split(':'); song.key = { k: +k, mode: md }; song.keyManual = true; store.set('key.' + song.id, { k: +k, mode: md, manual: true }); }
    metaChanged();
  }
  function setBpm(v) {
    if (!song.id) { toast('Lance d’abord un son'); return; }
    v = v ? Math.round(clamp(v, 40, 240) * 2) / 2 : 0;
    song.bpm = v; store.set('bpm.' + song.id, v); metaChanged();
  }
  const metaMsg = () => ({ t: 'meta', key: song.key ? keyName(song.key) + (song.keyManual ? '' : ' (auto)') : '', bpm: song.bpm || 0 });
  function metaInfo() { const m = metaMsg(); return [m.key ? 'Tonalité : ' + m.key : 'Tonalité : en écoute des voix…', m.bpm ? fmtBpm(m.bpm) + ' BPM' : 'tempo : à taper'].join(' · '); }
  let tempoView = null;
  function metaChanged() {
    for (const m of room.mics.values()) { m.chain && m.chain.set(m.fx, m.muted); m.panel && m.panel.setInfo(metaInfo()); }
    broadcast(metaMsg());
    $('#tempoLbl').textContent = song.bpm || song.key ? [song.bpm ? fmtBpm(song.bpm) + ' BPM' : '', song.key ? keyName(song.key) : ''].filter(Boolean).join(' · ') : 'Tempo';
    if (tempoView) tempoView();
  }
  const hostTap = makeTapper((b) => setBpm(b));

  // ---------- micros & joueurs ----------
  function getMic(id) {
    let m = room.mics.get(id);
    if (!m) { m = { id, pid: null, fx: defFx(), muted: false, conn: null, call: null, chain: null, audioEl: null, stream: null, floor: null }; room.mics.set(id, m); }
    return m;
  }
  function bindPlayer(m, pid, name, av) {
    pid = String(pid || m.id).slice(0, 32);
    let p = players.get(pid), isNew = !p;
    if (!p) { p = { pid, name: 'Micro', av: 0, pts: 0, shown: 0, songPts: 0, combo: 0, online: true }; players.set(pid, p); }
    p.name = String(name || p.name).slice(0, 14) || 'Micro'; p.av = clamp(parseInt(av, 10) || 0, 0, AVATARS.length - 1); p.online = true;
    m.pid = pid;
    renderBoard(); sendRanks();
    toast(isNew ? p.name + ' rejoint la partie' : p.name + ' est de retour'); UISound.play('pop');
  }
  function attachStream(m, stream) {
    if (m.chain) m.chain.stop();
    m.stream = stream;
    try { m.audioEl = new Audio(); m.audioEl.muted = true; m.audioEl.srcObject = stream; m.audioEl.play().catch(() => {}); } catch {}
    m.chain = makeChain(room.ctx.createMediaStreamSource(stream), m);
    m.chain.set(m.fx, m.muted);
  }
  function removeMic(id) {
    const m = room.mics.get(id); if (!m) return;
    m.chain && m.chain.stop();
    try { m.pcmNode && m.pcmNode.disconnect(); } catch {}
    try { m.pcmConn && m.pcmConn.close(); } catch {}
    try { m.audioEl && (m.audioEl.srcObject = null); } catch {}
    try { m.call && m.call.close(); } catch {}
    try { m.conn && m.conn.close(); } catch {}
    if ((id === 'local' || m.wired) && m.stream) m.stream.getTracks().forEach((t) => t.stop());
    room.mics.delete(id);
    const p = players.get(m.pid);
    if (p && ![...room.mics.values()].some((x) => x.pid === p.pid)) { p.online = false; renderBoard(); }
    if (id === 'local') $('#bLocal').textContent = 'Micro de cet appareil';
  }
  // latence estimée voix → haut-parleur : réseau + tampon de réception + sortie audio de cet appareil
  const outLat = () => room.ctx ? (room.ctx.baseLatency || 0) + (room.ctx.outputLatency || 0) : 0;
  setInterval(async () => {
    for (const m of room.mics.values()) {
      if (m.pcmNode) {
        try { m.conn && m.conn.open && m.conn.send({ t: 'ping', ts: performance.now() }); } catch {}
        if (m.rtt != null) {
          m.parts = { net: Math.round((m.rtt / 2) * 1000), buf: Math.round(m.bufMs || 0), out: Math.round(outLat() * 1000), cap: 10 };
          m.lat = m.parts.net + m.parts.buf + m.parts.out + m.parts.cap + 3;
        }
        continue;
      }
      const pc = m.call && m.call.peerConnection; if (!pc) continue;
      tightenReceivers(pc);
      try {
        const st = await pc.getStats(); let rtt = 0, jb = 0;
        st.forEach((r) => {
          if (r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated && r.currentRoundTripTime) rtt = r.currentRoundTripTime;
          if (r.type === 'inbound-rtp' && r.kind === 'audio' && r.jitterBufferEmittedCount) {
            const de = r.jitterBufferDelay - (m._jbD || 0), ce = r.jitterBufferEmittedCount - (m._jbC || 0);
            jb = ce > 0 ? de / ce : r.jitterBufferDelay / r.jitterBufferEmittedCount; m._jbD = r.jitterBufferDelay; m._jbC = r.jitterBufferEmittedCount;
          }
        });
        m.lat = Math.round((rtt / 2 + jb + 0.03 + outLat()) * 1000);
      } catch {}
    }
    if (!$('#lobby').hidden) renderJoined();
    const ol = outLat(), w = $('#latWarn');
    if (w) w.hidden = ol < 0.08, w.textContent = `La sortie audio de cet appareil ajoute ${Math.round(ol * 1000)} ms de retard (enceinte ou casque Bluetooth ?). Branchez une enceinte par câble pour chanter sans décalage.`;
  }, 2000);
  function broadcast(msg) { for (const m of room.mics.values()) { try { if (m.conn && m.conn.open) m.conn.send(msg); } catch {} } }

  function newCode() { let c = ''; const a = new Uint32Array(5); crypto.getRandomValues(a); for (const v of a) c += CODE_CHARS[v % CODE_CHARS.length]; return c; }
  function openRoom() {
    if (room.peer && !room.peer.destroyed) return;
    room.code = room.code || store.get('room', '') || newCode();
    store.set('room', room.code); paintRoom();
    if (typeof Peer === 'undefined') { setRoomStatus('Réseau indisponible : vérifie la connexion', 'err'); return; }
    setRoomStatus('Ouverture de la salle…');
    const peer = new Peer(PEER_PREFIX + room.code, { debug: 0 });
    room.peer = peer;
    peer.on('open', () => { setRoomStatus('Salle ouverte', 'ok'); paintRoom(); });
    peer.on('error', (e) => {
      if (e.type === 'unavailable-id') { room.code = newCode(); store.set('room', room.code); try { peer.destroy(); } catch {} room.peer = null; setTimeout(openRoom, 300); return; }
      if (e.type === 'peer-unavailable') return;
      setRoomStatus('Réseau : nouvel essai…', 'err');
      clearTimeout(room.retry); room.retry = setTimeout(() => { try { peer.destroy(); } catch {} room.peer = null; openRoom(); }, 4000);
    });
    peer.on('disconnected', () => { setRoomStatus('Reconnexion…'); setTimeout(() => { try { if (!peer.destroyed) peer.reconnect(); } catch {} }, 1500); });
    peer.on('connection', (conn) => {
      if (conn.label === 'pcm' || (conn.metadata && conn.metadata.kind === 'pcm')) { setupPcm(conn); return; }
      const m = getMic(conn.peer); m.conn = conn;
      conn.on('open', () => {
        conn.send({ t: 'song', title: cur ? cur.title : '' }); conn.send(metaMsg());
        const L = Ly.lines && Ly.lines[Ly.disp];
        if (L) conn.send({ t: 'line', c: L.text, n: (Ly.lines[Ly.disp + 1] || {}).text || '' });
      });
      conn.on('data', (d) => onMicData(m, d));
      conn.on('close', () => removeMic(conn.peer));
      conn.on('error', () => removeMic(conn.peer));
    });
    peer.on('call', async (call) => {
      const m = getMic(call.peer); m.call = call;
      await ensureAudio();
      call.answer(undefined, { sdpTransform: lowLatencySDP });
      call.on('stream', (s) => { tightenReceivers(call.peerConnection); attachStream(m, s); });
      call.on('close', () => removeMic(call.peer));
      call.on('error', () => removeMic(call.peer));
    });
  }
  async function setupPcm(conn) {
    const m = getMic(conn.peer); m.pcmConn = conn;
    await ensureAudio();
    if (!room.pcmOK) { try { conn.close(); } catch {} return; }
    if (m.chain) m.chain.stop();
    const node = new AudioWorkletNode(room.ctx, 'kk-player', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1] });
    m.pcmNode = node;
    node.port.onmessage = (e) => { if (e.data && e.data.lvl != null) m.bufMs = (e.data.lvl / room.ctx.sampleRate) * 1000; };
    m.chain = makeChain(node, m); m.chain.set(m.fx, m.muted);
    conn.on('data', (d) => {
      if (d instanceof ArrayBuffer) node.port.postMessage({ pcm: d, sr: m.sr || room.ctx.sampleRate }, [d]);
      else if (typeof Blob !== 'undefined' && d instanceof Blob) d.arrayBuffer().then((c) => node.port.postMessage({ pcm: c, sr: m.sr || room.ctx.sampleRate }, [c]));
      else if (d && d.buffer instanceof ArrayBuffer) { const c = d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength); node.port.postMessage({ pcm: c, sr: m.sr || room.ctx.sampleRate }, [c]); }
    });
    conn.on('close', () => { if (m.pcmConn === conn) { try { node.disconnect(); } catch {} m.pcmNode = null; } });
  }
  function onMicData(m, d) {
    if (!d || typeof d !== 'object') return;
    if (d.t === 'hi') { if (d.fx) Object.assign(m.fx, sanitizeFx(d.fx)); m.muted = !!d.muted; if (typeof d.sr === 'number' && d.sr >= 8000 && d.sr <= 96000) m.sr = d.sr; bindPlayer(m, d.pid, d.name, d.av); }
    if (d.t === 'pong' && typeof d.ts === 'number') m.rtt = (performance.now() - d.ts) / 1000;
    if (d.t === 'fx' && d.fx) Object.assign(m.fx, sanitizeFx(d.fx));
    if (d.t === 'mute') m.muted = !!d.v;
    if (d.t === 'bpm' && typeof d.v === 'number' && isFinite(d.v)) setBpm(d.v);
    m.chain && m.chain.set(m.fx, m.muted);
    if (m.panel) m.panel.sync(m.fx);
  }
  function sanitizeFx(f) {
    const o = {};
    for (const k of ['vol', 'rev', 'dly', 'tune']) if (typeof f[k] === 'number' && isFinite(f[k])) o[k] = clamp(f[k], 0, k === 'vol' ? 1.6 : 1);
    if (f.key === 'auto') o.key = 'auto'; else if (typeof f.key === 'number' || typeof f.key === 'string') o.key = clamp(parseInt(f.key, 10) || 0, 0, 11);
    if (['auto', 'chrom', 'maj', 'min'].includes(f.scale)) o.scale = f.scale;
    if (DIVS[f.div]) o.div = f.div;
    if (typeof f.preset === 'string') o.preset = f.preset.slice(0, 12);
    return o;
  }
  function setRoomStatus(t, c) { const s = $('#rStatus'); s.className = 'status ' + (c || ''); s.lastElementChild.textContent = t; }
  const micUrl = () => location.origin + location.pathname + '?mic=' + (room.code || '');
  let qrFor = '';
  function paintRoom() {
    $('#roomCode').textContent = room.code || '·····';
    const q = $('#qr');
    if (!room.code || qrFor === room.code) return;
    q.innerHTML = '';
    if (typeof QRCode !== 'undefined') { try { new QRCode(q, { text: micUrl(), width: 512, height: 512, colorDark: '#0d0c10', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M }); qrFor = room.code; } catch {} }
    else q.innerHTML = '<span style="color:#0d0c10;font-size:14px">QR indisponible : utilisez le code</span>';
  }
  function showLobby() { $('#lobby').hidden = false; closeDrawer(); renderJoined(); paintRoom(); game.classList.remove('idle'); }
  $('#bLobby').addEventListener('click', async () => { await ensureAudio(); openRoom(); showLobby(); });
  $('#bLobbyGo').addEventListener('click', () => { $('#lobby').hidden = true; if (!cur) openDrawer(); });
  $('#bCopy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(micUrl()); toast('Lien copié'); } catch { toast(micUrl()); } });
  $('#bNewCode').addEventListener('click', () => {
    for (const id of [...room.mics.keys()]) if (id !== 'local') removeMic(id);
    try { room.peer && room.peer.destroy(); } catch {}
    room.peer = null; room.code = newCode(); store.set('room', room.code); qrFor = ''; openRoom(); paintRoom();
  });
  $('#bLocal').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    if (room.mics.has('local')) { removeMic('local'); return; }
    try {
      await ensureAudio();
      const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const m = getMic('local'); m.stream = s;
      m.chain = makeChain(room.ctx.createMediaStreamSource(s), m); m.chain.set(m.fx, m.muted);
      bindPlayer(m, 'local', 'Hôte', 7); b.textContent = 'Couper le micro de cet appareil';
      scanInputs(true);
    } catch { toast('Micro refusé ou indisponible'); }
  });

  // ---------- micros branchés par câble (iPhone en USB, micro USB, interface audio) ----------
  // Un iPhone branché au Mac apparaît comme un micro (Continuity Camera) : on le détecte et on le
  // transforme en joueur, sans passer par le wifi.
  const VIRTUAL = /blackhole|loopback|soundflower|zoom|teams|krisp|aggregate|agrégé|multi-output|virtual|default|par défaut|communications/i;
  const PHONE = /iphone|ipad|android|galaxy|pixel/i;
  let knownInputs = null, wiredBusy = false;
  const shortName = (label) => {
    const l = String(label || '').replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '').replace(/\s*(microphone|micro)\s*$/i, '').trim();
    if (/iphone/i.test(l)) { const m = l.match(/iphone (?:de |of )?(.+)/i); return m && !/^\d/.test(m[1]) ? m[1].replace(/[’']s$/, '').slice(0, 14) : 'iPhone'; }
    return l.slice(0, 14) || 'Micro câble';
  };
  async function addWiredMic(dev, silent) {
    const id = 'wired:' + dev.deviceId;
    if (room.mics.has(id)) return;
    try {
      await ensureAudio();
      const s = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: dev.deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false, latency: 0, channelCount: 1 } });
      const m = getMic(id); m.stream = s; m.wired = true; m.label = dev.label;
      m.chain = makeChain(room.ctx.createMediaStreamSource(s), m); m.chain.set(m.fx, m.muted);
      let h = 0; for (const c of dev.label || id) h = (h * 31 + c.charCodeAt(0)) | 0;
      bindPlayer(m, 'wired:' + (dev.label || dev.deviceId), shortName(dev.label), Math.abs(h) % AVATARS.length);
      if (!silent) toast('Micro branché : ' + (dev.label || 'micro USB') + ' · sans wifi, sans latence réseau');
    } catch (e) { if (!silent) toast('Micro branché détecté, mais l’accès a été refusé'); }
  }
  async function scanInputs(initial) {
    if (wiredBusy || !navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    wiredBusy = true;
    try {
      const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
      if (!list.some((d) => d.label)) { wiredBusy = false; return; }            // pas encore la permission micro
      const ids = new Set(list.map((d) => d.deviceId));
      for (const m of [...room.mics.values()]) if (m.wired && !ids.has(m.id.slice(6))) { toast((m.label || 'Micro') + ' débranché'); removeMic(m.id); }
      for (const d of list) {
        if (VIRTUAL.test(d.label)) continue;
        const isNew = knownInputs && !knownInputs.has(d.deviceId);
        if (PHONE.test(d.label) || (isNew && !initial)) await addWiredMic(d);   // téléphone : toujours ; autre micro : seulement s'il vient d'être branché
      }
      knownInputs = ids;
    } catch {}
    wiredBusy = false;
  }
  async function wiredReady() {
    let ok = /Electron/i.test(navigator.userAgent);
    try { if (!ok && navigator.permissions) ok = (await navigator.permissions.query({ name: 'microphone' })).state === 'granted'; } catch {}
    if (ok) scanInputs(true);
  }
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', () => { if (!game.hidden) setTimeout(() => scanInputs(false), 600); });
  $('#bPlay').addEventListener('click', () => setTimeout(wiredReady, 400));
  setInterval(() => { if (!game.hidden && knownInputs) scanInputs(false); }, 5000);   // filet de sécurité si l'événement ne vient pas

  renderBoard(); renderNow();
}

// ---------- démarrage ----------
if (MIC_CODE || params.has('mic')) startMicMode(); else startHost();
}
