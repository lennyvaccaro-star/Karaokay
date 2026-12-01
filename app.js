/* Karaokay — karaoké jukebox (PWA)
   Vidéos : YouTube IFrame API · Paroles synchronisées : LRCLIB · Micros : WebRTC via PeerJS */
{
'use strict';

// ---------- utilitaires ----------
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const store = {
  get(k, d) { try { const v = localStorage.getItem('mo.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('mo.' + k, JSON.stringify(v)); } catch {} },
};
const decodeEnt = (s) => { const t = document.createElement('textarea'); t.innerHTML = s; return t.value; };
const fmtDur = (s) => (!s && s !== 0) ? '' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const fmtOff = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1).replace('.', ',') + ' s';
const icon = (d) => `<svg class="i" viewBox="0 0 24 24">${d}</svg>`;
const IC = {
  x: icon('<path d="M18 6 6 18M6 6l12 12"/>'),
  up: icon('<path d="m6 15 6-6 6 6"/>'),
  play: icon('<path d="m7 4 13 8-13 8z"/>'),
  mic: icon('<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4"/>'),
  micOff: icon('<path d="M3 3l18 18M9 9v2a3 3 0 0 0 5 2.2M15 9.3V5a3 3 0 0 0-5.7-1.3M19 11a7 7 0 0 1-1.1 3.8M5 11a7 7 0 0 0 11.3 5.5M12 18v4"/>'),
  copy: icon('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>'),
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
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (MIC_CODE || micsActive())) keepAwake(); });

const params = new URLSearchParams(location.search);
const MIC_CODE = (params.get('mic') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
const PEER_PREFIX = 'karaokay-k7-';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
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
// tap tempo : médiane des intervalles entre les tapes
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
// estimation de tonalité (profils de Krumhansl-Kessler)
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
      <div><label>Écho (delay)</label><input type="range" min="0" max="1" step="0.01" data-k="dly"></div>
      <div><label>Autotune</label><input type="range" min="0" max="1" step="0.01" data-k="tune"></div>
      <div><label>Tonalité de l'autotune</label><select data-k="key"><option value="auto">Auto (celle du son)</option>${NOTES.map((n, i) => `<option value="${i}">${n}</option>`).join('')}</select></div>
      <div><label>Gamme</label><select data-k="scale"><option value="auto">Auto (celle du son)</option><option value="chrom">Chromatique (effet robot)</option><option value="maj">Majeure</option><option value="min">Mineure</option></select></div>
      <div><label>Écho calé sur le tempo</label><select data-k="div">${Object.entries(DIVS).map(([k, d]) => `<option value="${k}">${d.l}</option>`).join('')}</select></div>
    </div>
    <div class="small muted" data-info style="margin-top:6px"></div>`;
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

// ---------- intro animée : boule à facettes qui tourne + nom au centre ----------
function runIntro() {
  return new Promise((done) => {
    const intro = $('#intro'), cv = $('#inCv'), lock = $('#lock'), lw = $('#lw'), tag = $('#inTag');
    const g = cv.getContext('2d');
    let W = 0, H = 0, R = 0, cx = 0, cy = 0, dpr = 1;
    const fit = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = innerWidth; H = innerHeight; cv.width = W * dpr; cv.height = H * dpr;
      R = Math.min(W * 0.27, H * 0.2, 190); cx = W / 2; cy = H * 0.46;
      lock.style.top = cy + 'px'; tag.style.top = (cy + R + 34) + 'px';
      lw.style.fontSize = '100px';
      const w = lw.offsetWidth || 1;                            // le nom = 1,55 × le diamètre de la boule
      lw.style.fontSize = Math.min((100 * R * 3.1) / w, (100 * W * 0.92) / w) + 'px';
    };
    // facettes (graine fixe : la même boule à chaque ouverture)
    let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const rows = 17, F = [];
    for (let i = 0; i < rows; i++) {
      const la0 = -Math.PI / 2 + Math.PI * i / rows, la1 = la0 + Math.PI / rows, lam = (la0 + la1) / 2;
      const n = Math.max(6, Math.round(2 * rows * Math.cos(lam)));
      for (let j = 0; j < n; j++) {
        const r = rnd();
        F.push({ la0, la1, lam, lo: (2 * Math.PI * j) / n, hw: Math.PI / n, ty: r < 0.15 ? 'red' : r < 0.24 ? 'org' : r < 0.27 ? 'wine' : 'sil', jit: rnd() * 0.12 - 0.06 });
      }
    }
    const L = (() => { const v = [-0.55, 0.62, 0.56], m = Math.hypot(...v); return v.map((x) => x / m); })();
    const PAL = { sil: [[26, 12, 24], [239, 227, 230]], red: [[110, 8, 18], [255, 70, 80]], org: [[150, 50, 20], [255, 170, 110]], wine: [[45, 10, 28], [120, 30, 70]] };
    const specks = Array.from({ length: 60 }, () => ({ x: Math.random(), y: Math.random(), r: 1 + Math.random() * 4, a: 0.12 + Math.random() * 0.4, c: Math.random() < 0.6 ? '255,60,70' : Math.random() < 0.5 ? '255,150,90' : '255,240,230', p: Math.random() * 6 }));
    const glints = [];
    const star = (x, y, s, a) => {
      g.save(); g.translate(x, y); g.globalAlpha = a; g.fillStyle = '#fff';
      g.beginPath(); g.moveTo(0, -s); g.quadraticCurveTo(s * 0.1, -s * 0.1, s, 0); g.quadraticCurveTo(s * 0.1, s * 0.1, 0, s);
      g.quadraticCurveTo(-s * 0.1, s * 0.1, -s, 0); g.quadraticCurveTo(-s * 0.1, -s * 0.1, 0, -s); g.fill();
      g.globalAlpha = a * 0.5; g.beginPath(); g.arc(0, 0, s * 0.35, 0, 7); g.fill(); g.restore();
    };
    function draw(t) {
      const th = t * 1.9;                                          // rotation de la boule
      const pop = Math.min(1, t / 0.45), sc = 0.55 + 0.45 * (1 - Math.pow(1 - pop, 3));
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
      // reflets qui balaient la pièce
      for (const s of specks) {
        const x = ((s.x * (W + 60) + th * W * 0.09) % (W + 60)) - 30, y = s.y * H;
        g.fillStyle = `rgba(${s.c},${(s.a * (0.6 + 0.4 * Math.sin(t * 5 + s.p)) * pop).toFixed(3)})`;
        g.beginPath(); g.arc(x, y, s.r, 0, 7); g.fill();
      }
      // halo rouge derrière la boule
      const halo = g.createRadialGradient(cx, cy, R * 0.6, cx, cy, R * 2.3);
      halo.addColorStop(0, `rgba(255,45,58,${0.35 * pop})`); halo.addColorStop(1, 'rgba(255,45,58,0)');
      g.fillStyle = halo; g.fillRect(0, 0, W, H);
      g.save(); g.translate(cx, cy); g.scale(sc, sc); g.rotate(-0.28);
      g.beginPath(); g.arc(0, 0, R, 0, 7); g.save(); g.clip();
      g.fillStyle = '#12060c'; g.fillRect(-R, -R, 2 * R, 2 * R);
      g.strokeStyle = '#07040a'; g.lineWidth = R / 95; g.lineJoin = 'round';
      const P = (la, lo) => [R * Math.cos(la) * Math.sin(lo), -R * Math.sin(la)];
      for (const f of F) {
        let c = ((f.lo + f.hw + th) % (2 * Math.PI)); if (c > Math.PI) c -= 2 * Math.PI;
        if (Math.abs(c) > Math.PI / 2 + f.hw) continue;
        const a0 = Math.max(-Math.PI / 2, c - f.hw), a1 = Math.min(Math.PI / 2, c + f.hw);
        if (a1 <= a0) continue;
        const nx = Math.cos(f.lam) * Math.sin(c), ny = Math.sin(f.lam), nz = Math.cos(f.lam) * Math.cos(c);
        const d = nx * L[0] + ny * L[1] + nz * L[2], lam = Math.max(0, d);
        const spec = Math.pow(Math.max(0, 2 * d * nz - L[2]), 36);
        const [lo, hi] = PAL[f.ty];
        let k = f.ty === 'sil' ? 0.06 + 0.9 * Math.pow(lam, 1.5) + f.jit : 0.3 + 0.7 * lam + f.jit;
        k = Math.max(0, Math.min(1, k));
        let col = lo.map((v, i) => v + (hi[i] - v) * k);
        col = col.map((v) => v + (255 - v) * Math.min(1, spec * 1.4));
        g.fillStyle = `rgb(${col[0] | 0},${col[1] | 0},${col[2] | 0})`;
        const p = [P(f.la0, a0), P(f.la0, a1), P(f.la1, a1), P(f.la1, a0)];
        g.beginPath(); g.moveTo(...p[0]); g.lineTo(...p[1]); g.lineTo(...p[2]); g.lineTo(...p[3]); g.closePath(); g.fill(); g.stroke();
        if (spec > 0.5 && Math.random() < 0.05) { const m = P(f.lam, c); glints.push({ x: m[0], y: m[1], s: R * (0.08 + 0.1 * spec), b: t }); }
      }
      // lumière : rebond rouge, brillance, bord sombre
      let gr = g.createRadialGradient(R * 0.55, R * 0.6, 0, R * 0.55, R * 0.6, R * 0.8); gr.addColorStop(0, 'rgba(255,40,55,.55)'); gr.addColorStop(1, 'rgba(255,40,55,0)'); g.fillStyle = gr; g.fillRect(-R, -R, 2 * R, 2 * R);
      gr = g.createRadialGradient(-R * 0.38, -R * 0.42, 0, -R * 0.38, -R * 0.42, R * 0.6); gr.addColorStop(0, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(-R, -R, 2 * R, 2 * R);
      gr = g.createRadialGradient(-R * 0.25, -R * 0.3, R * 0.6, -R * 0.25, -R * 0.3, R * 1.4); gr.addColorStop(0, 'rgba(5,2,6,0)'); gr.addColorStop(0.75, 'rgba(5,2,6,.55)'); gr.addColorStop(1, 'rgba(5,2,6,.9)'); g.fillStyle = gr; g.fillRect(-R, -R, 2 * R, 2 * R);
      g.restore();
      g.strokeStyle = 'rgba(255,74,82,.5)'; g.lineWidth = 2; g.beginPath(); g.arc(0, 0, R - 1, 0, 7); g.stroke();
      // éclats qui scintillent
      for (let i = glints.length - 1; i >= 0; i--) { const e = (t - glints[i].b) / 0.45; if (e >= 1) { glints.splice(i, 1); continue; } star(glints[i].x, glints[i].y, glints[i].s * Math.sin(Math.PI * e), 0.95); }
      star(-R * 0.42, -R * 0.46, R * (0.2 + 0.05 * Math.sin(t * 7)), 0.95);
      g.restore();
    }
    let finished = false, raf = 0;
    const finish = () => { if (finished) return; finished = true; cancelAnimationFrame(raf); intro.classList.add('out'); setTimeout(() => intro.remove(), 650); done(); };
    intro.addEventListener('pointerdown', finish, { once: true });
    fit(); addEventListener('resize', fit);
    if (document.fonts && document.fonts.load) document.fonts.load('800 100px Unbounded').then(fit, () => {});
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      draw(1.2); intro.classList.add('name', 'tag'); lw.style.animation = 'none'; lw.style.opacity = 1; lw.style.transform = 'rotate(-6deg)'; lw.style.backgroundPosition = '0 0';
      setTimeout(finish, 1600); return;
    }
    const t0 = performance.now();
    const loop = (now) => { const t = (now - t0) / 1000; draw(t); if (!finished) raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    setTimeout(() => intro.classList.add('name'), 700);
    setTimeout(() => intro.classList.add('tag'), 2100);
    setTimeout(finish, 3500);
  });
}

// ---------- feuille modale ----------
let closeSheet = null;
function openSheet(title, body, onClose) {
  if (closeSheet) closeSheet();
  const root = $('#sheetRoot');
  const sh = document.createElement('div'); sh.className = 'sheet';
  sh.innerHTML = `<div class="box" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="sh-h"><h2>${esc(title)}</h2><button class="btn ico ghost" data-close aria-label="Fermer">${IC.x}</button></div></div>`;
  sh.firstChild.appendChild(body);
  root.appendChild(sh);
  const close = () => { if (!sh.isConnected) return; sh.remove(); closeSheet = null; document.removeEventListener('keydown', onKey); onClose && onClose(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  sh.addEventListener('click', (e) => { if (e.target === sh || e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  closeSheet = close;
  return close;
}

// =====================================================================
//                          MODE TÉLÉPHONE-MICRO
// =====================================================================
function startMicMode() {
  $('#micApp').hidden = false;
  const codeIn = $('#mCode'), nameIn = $('#mName');
  codeIn.value = MIC_CODE || store.get('lastCode', '');
  nameIn.value = store.get('name', '');
  $('#mBack').addEventListener('click', (e) => { e.preventDefault(); location.href = location.pathname; });
  const st = $('#mStatus');
  const setStatus = (txt, cls) => { st.className = 'status ' + (cls || ''); st.lastElementChild.textContent = txt; };
  const saved = store.get('micFx', {});
  if (saved.v !== 2) { delete saved.key; delete saved.scale; }
  const fx = Object.assign(defFx(), saved);
  let stream = null, peer = null, conn = null, call = null, muted = false, retryT = null, ctx = null, an = null;

  const panel = fxPanel(fx, () => { store.set('micFx', fx); send({ t: 'fx', fx }); });
  $('#mFx').append(Object.assign(document.createElement('h3'), { textContent: 'Effets de ta voix' }), panel);

  const send = (m) => { try { if (conn && conn.open) conn.send(m); } catch {} };

  function connect() {
    clearTimeout(retryT);
    if (typeof Peer === 'undefined') { setStatus('Module réseau non chargé', 'err'); return; }
    try { peer && peer.destroy(); } catch {}
    const code = codeIn.value.trim().toUpperCase();
    const hostId = PEER_PREFIX + code;
    setStatus('Connexion…');
    peer = new Peer(undefined, { debug: 0 });
    peer.on('open', () => {
      conn = peer.connect(hostId, { reliable: true, metadata: { name: nameIn.value.trim() } });
      conn.on('open', () => {
        setStatus('Connecté · salle ' + code, 'ok');
        send({ t: 'hi', name: nameIn.value.trim() || 'Micro', fx, muted });
        call = peer.call(hostId, stream, { metadata: { name: nameIn.value.trim() } });
        call.on('close', () => retry('Appel terminé'));
        call.on('error', () => retry('Appel coupé'));
      });
      conn.on('data', onHost);
      conn.on('close', () => retry('Jukebox déconnecté'));
      conn.on('error', () => retry('Erreur de liaison'));
    });
    peer.on('error', (e) => {
      if (e.type === 'peer-unavailable') retry('Salle ' + code + ' introuvable, nouvel essai…');
      else if (e.type === 'network' || e.type === 'server-error' || e.type === 'socket-error') retry('Réseau indisponible, nouvel essai…');
      else retry('Erreur : ' + e.type);
    });
  }
  function retry(msg) {
    setStatus(msg, 'err');
    clearTimeout(retryT); retryT = setTimeout(connect, 3000);
  }
  function onHost(m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'line') { $('#mLc').textContent = m.c || '♪'; $('#mLn').textContent = m.n || ''; }
    if (m.t === 'song') { $('#mLc').textContent = m.title ? '♪ ' + m.title : 'En attente du prochain son'; $('#mLn').textContent = ''; }
    if (m.t === 'fx' && m.fx) { panel.sync(m.fx); store.set('micFx', fx); }
    if (m.t === 'meta') {
      const t = [m.key ? 'Tonalité : ' + m.key : 'Tonalité : en écoute…', m.bpm ? fmtBpm(m.bpm) + ' BPM' : 'tempo : tape-le'].join(' · ');
      $('#mMeta').textContent = t; panel.setInfo(t);
    }
    if (m.t === 'mute') setMute(!!m.v, false);
    if (m.t === 'kick') { setStatus('Retiré par le jukebox', 'err'); clearTimeout(retryT); try { peer.destroy(); } catch {} }
  }
  function setMute(v, notify = true) {
    muted = v;
    stream && stream.getAudioTracks().forEach((t) => (t.enabled = !v));
    $('#mMute').classList.toggle('off', v);
    $('#mMute').innerHTML = (v ? IC.micOff : IC.mic) + `<small id="mMuteTxt">${v ? 'COUPÉ' : 'EN DIRECT'}</small>`;
    if (notify) send({ t: 'mute', v });
  }
  $('#mMute').addEventListener('click', () => setMute(!muted));
  const tap = makeTapper((bpm) => { send({ t: 'bpm', v: bpm }); $('#mTap').textContent = Math.round(bpm) + ' BPM'; });
  $('#mTap').addEventListener('click', () => { if (tap() < 3) $('#mTap').textContent = 'Tape encore…'; });

  $('#mGo').addEventListener('click', async () => {
    const code = codeIn.value.trim().toUpperCase();
    if (code.length < 4) { toast('Entre le code affiché sur le jukebox'); codeIn.focus(); return; }
    if (!nameIn.value.trim()) nameIn.value = 'Micro ' + Math.floor(Math.random() * 90 + 10);
    store.set('name', nameIn.value.trim()); store.set('lastCode', code);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast('Micro indisponible : ouvre la page en https'); return; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1, latency: 0 } });
    } catch (e) { toast('Autorise le micro pour chanter'); return; }
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      an = ctx.createAnalyser(); an.fftSize = 512; ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Float32Array(an.fftSize);
      const loop = () => { an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; const lv = muted ? 0 : clamp(Math.sqrt(s / buf.length) * 5, 0, 1); $('#mMute').style.setProperty('--lv', lv.toFixed(3)); requestAnimationFrame(loop); };
      loop();
    } catch {}
    $('#mStart').hidden = true; $('#mLive').hidden = false;
    keepAwake();
    connect();
  });
}

// =====================================================================
//                              MODE JUKEBOX
// =====================================================================
function startHost() {
  $('#host').hidden = false;

  // ---------- état ----------
  let cur = null;                                   // chanson en cours
  let queue = store.get('queue', []);
  let hist = store.get('hist', []);
  let mode = store.get('mode', 'clip');
  let fsIdx = store.get('fsIdx', 1);
  const SIZES = [3.4, 4.4, 5.6, 7];
  const stage = $('#stage');
  stage.style.setProperty('--fs', SIZES[fsIdx] + 'cqw');

  // ---------- lecteur YouTube ----------
  let player = null, ytReady = false;
  const clock = { base: 0, at: performance.now(), playing: false };
  const now = () => clock.playing ? clock.base + (performance.now() - clock.at) / 1000 : clock.base;
  window.onYouTubeIframeAPIReady = () => {
    const pv = { playsinline: 1, rel: 0, modestbranding: 1, fs: 0, iv_load_policy: 3, cc_load_policy: 0, controls: 1 };
    if (/^https?:/.test(location.protocol)) pv.origin = location.origin;
    player = new YT.Player('yt', {
      width: '100%', height: '100%', playerVars: pv,
      events: {
        onReady: () => { ytReady = true; if (cur) player.cueVideoById(cur.id); },
        onStateChange: (e) => {
          if (e.data === 0) next(true);
          if (e.data === 1) keepAwake();
          syncClock(true);
        },
        onError: () => { toast('Cette vidéo refuse la lecture intégrée, on passe à la suivante'); setTimeout(() => next(true), 1200); },
      },
    });
  };
  const yts = document.createElement('script'); yts.src = 'https://www.youtube.com/iframe_api'; document.head.appendChild(yts);

  function syncClock(force) {
    if (!player || !ytReady || !player.getCurrentTime) return;
    let t = 0, s = -1;
    try { t = player.getCurrentTime() || 0; s = player.getPlayerState(); } catch { return; }
    const playing = s === 1;
    const n = now();
    if (force || !playing || !clock.playing || Math.abs(t - n) > 0.3) { clock.base = t; clock.at = performance.now(); }
    else { clock.base = n + (t - n) * 0.25; clock.at = performance.now(); }
    clock.playing = playing;
  }
  setInterval(syncClock, 200);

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
      if (r.instrumental) continue;
      if (!r.syncedLyrics && !r.plainLyrics) continue;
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
      const dur = Math.max(0.7, Math.min(gap * 0.94, tot * 0.29 + 0.3));
      let acc = L.t;
      L.words = ws.map((w, j) => { const d = (dur * wt2[j]) / tot, o = { w, t: acc, d }; acc += d; return o; });
      L.end = L.t + dur;
    }
    return out.filter((l) => l.text);
  }

  const Ly = { lines: null, plain: '', disp: -2, spans: [], pos: [], ps: [], fs: 16, cands: [], info: null };
  const lcur = $('#lcur'), ball = $('#ball'), lnext = $('#lnext'), lmsg = $('#lmsg'), dots = $('#dots'), lyrBox = $('#lyr');
  function setLyrMsg(m) { lmsg.textContent = m || ''; }
  function resetLyrics() { Ly.lines = null; Ly.plain = ''; Ly.info = null; Ly.cands = []; Ly.disp = -2; clearLine(); lnext.textContent = ''; dots.style.display = 'none'; renderNow(); }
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
    } catch {
      if (song === cur) setLyrMsg('Paroles indisponibles pour le moment (LRCLIB injoignable).');
    }
  }
  function applyLyr(song, r) {
    if (song !== cur) return;
    Ly.info = { id: r.id, artist: r.artistName, track: r.trackName, synced: !!r.syncedLyrics };
    Ly.lines = r.syncedLyrics ? parseLRC(r.syncedLyrics) : null;
    Ly.plain = r.plainLyrics || '';
    Ly.disp = -2; clearLine();
    store.set('lyr.' + song.id, r.id);
    setLyrMsg(Ly.lines ? '' : 'Paroles non synchronisées : ouvre « Paroles » pour les lire.');
    renderNow();
  }
  function applyCustomLRC(txt) {
    const lines = parseLRC(txt);
    if (!lines.length) { toast('Format LRC attendu : [01:23.45] ligne'); return false; }
    Ly.info = { id: null, artist: 'Paroles collées', track: '', synced: true }; Ly.lines = lines; Ly.disp = -2; clearLine(); setLyrMsg(''); renderNow();
    return true;
  }

  // ---------- rendu des paroles + boule ----------
  function buildLine(d) {
    Ly.disp = d; clearLine();
    const L = Ly.lines[d];
    if (L) {
      for (const w of L.words) { const s = document.createElement('span'); s.className = 'w'; s.textContent = w.w; lcur.appendChild(s); Ly.spans.push(s); }
      measure();
    }
    const n = Ly.lines[d + 1];
    lnext.textContent = n ? n.text : '';
    Ly.ps = Ly.spans.map(() => -1);
    broadcast({ t: 'line', c: L ? L.text : '', n: n ? n.text : '' });
  }
  function measure() {
    Ly.fs = parseFloat(getComputedStyle(lcur).fontSize) || 20;
    Ly.pos = Ly.spans.map((s) => ({ c: s.offsetLeft + s.offsetWidth / 2, top: s.offsetTop + Ly.fs * 0.12 }));
  }
  new ResizeObserver(() => { if (Ly.spans.length) measure(); }).observe(stage);

  function frame() {
    requestAnimationFrame(frame);
    const lines = Ly.lines;
    if (!cur || !lines || !lines.length || lyrBox.classList.contains('hide')) { if (dots.style.display !== 'none') dots.style.display = 'none'; return; }
    const lt = now() - (cur.offset || 0);
    let i = -1;
    for (let k = 0; k < lines.length; k++) { if (lines[k].t <= lt) i = k; else break; }
    let d = i < 0 ? 0 : i;
    if (i >= 0 && lt > lines[i].end + 0.6 && lines[i + 1]) d = i + 1;
    const last = i === lines.length - 1 && lt > lines[i].end + 4;
    if (last) { if (Ly.disp !== -1) { Ly.disp = -1; clearLine(); lnext.textContent = ''; broadcast({ t: 'line', c: '♪', n: '' }); } dots.style.display = 'none'; return; }
    if (d !== Ly.disp) buildLine(d);
    const L = lines[d], W = L.words, P = Ly.pos;
    // compte à rebours avant une reprise
    const prevEnd = d > 0 ? lines[d - 1].end : 0, wait = L.t - lt;
    if (wait > 0 && wait <= 3.2 && L.t - prevEnd >= 4) {
      dots.style.display = 'flex';
      [...dots.children].forEach((e, j) => e.classList.toggle('on', j < Math.ceil(wait)));
    } else if (dots.style.display !== 'none') dots.style.display = 'none';
    // remplissage des mots
    for (let j = 0; j < W.length; j++) {
      const p = Math.round(clamp((lt - W[j].t) / W[j].d, 0, 1) * 100) / 100;
      if (p !== Ly.ps[j]) { Ly.ps[j] = p; Ly.spans[j].style.setProperty('--p', p); }
    }
    // la boule
    if (!P.length || store.get('ball', true) === false) { ball.classList.remove('on'); return; }
    const bs = Ly.fs * 0.36, H = Ly.fs * 0.7;
    let x, y;
    if (lt < W[0].t) {
      if (W[0].t - lt > 3.2) { ball.classList.remove('on'); return; }
      const u = clamp(1 - (W[0].t - lt) / 0.6, 0, 1);
      const x0 = P[0].c - Ly.fs * 1.1;
      x = x0 + (P[0].c - x0) * u; y = P[0].top - (u > 0 ? H * 4 * u * (1 - u) : 0);
    } else {
      let k = 0; while (k + 1 < W.length && W[k + 1].t <= lt) k++;
      if (k + 1 < W.length) {
        const u = clamp((lt - W[k].t) / (W[k + 1].t - W[k].t), 0, 1);
        const hh = H * clamp((W[k + 1].t - W[k].t) / 0.35, 0.35, 1);
        x = P[k].c + (P[k + 1].c - P[k].c) * u; y = P[k].top + (P[k + 1].top - P[k].top) * u - hh * 4 * u * (1 - u);
      } else {
        const u = clamp((lt - W[k].t) / Math.max(0.2, W[k].d), 0, 1);
        x = P[k].c; y = P[k].top - H * 0.25 * Math.sin(Math.PI * u);
      }
    }
    ball.classList.add('on');
    ball.style.transform = `translate(${x}px,${y - bs}px)`;
  }
  requestAnimationFrame(frame);

  // ---------- lecture / file ----------
  function renderNow() {
    $('#empty').hidden = !!cur;
    $('#nowTitle').textContent = cur ? (cur.title || 'Chargement…') : 'Rien en lecture';
    const src = $('#nowSrc');
    if (!cur) src.textContent = 'Les paroles synchronisées viennent de LRCLIB.';
    else if (Ly.info) src.innerHTML = `Paroles : <b>${esc(Ly.info.artist)}${Ly.info.track ? ' – ' + esc(Ly.info.track) : ''}</b> · ${Ly.info.synced ? 'synchronisées' : 'non synchronisées'}`;
    else src.textContent = lmsg.textContent || 'Recherche des paroles…';
    $('#offV').textContent = fmtOff(cur ? cur.offset || 0 : 0);
  }
  function play(song) {
    cur = { ...song, offset: store.get('off.' + song.id, 0) };
    resetLyrics();
    if (player && ytReady) { player.loadVideoById(cur.id); }
    hist = [{ id: song.id, title: song.title, author: song.author, dur: song.dur }, ...hist.filter((h) => h.id !== song.id)].slice(0, 40);
    store.set('hist', hist); renderLists(); renderNow();
    broadcast({ t: 'song', title: song.title || '' });
    songMeta(song.id);
    stage.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    if (!song.title) waitMeta(cur);
    else findLyrics(cur);
  }
  function waitMeta(song, n = 0) {
    if (song !== cur) return;
    let vd = null; try { vd = player && player.getVideoData && player.getVideoData(); } catch {}
    if (vd && vd.title) {
      song.title = vd.title; song.author = vd.author || '';
      try { song.dur = player.getDuration() || 0; } catch {}
      hist = hist.map((h) => (h.id === song.id ? { ...h, title: song.title, author: song.author } : h)); store.set('hist', hist); renderLists();
      renderNow(); broadcast({ t: 'song', title: song.title }); findLyrics(song); return;
    }
    if (n < 30) setTimeout(() => waitMeta(song, n + 1), 400);
    else { song.title = 'Vidéo YouTube'; renderNow(); setLyrMsg('Titre inconnu : touche « Paroles » pour chercher les paroles.'); }
  }
  function next(auto) {
    if (queue.length) { const s = queue.shift(); store.set('queue', queue); play(s); }
    else if (!auto) toast('La file d\'attente est vide');
    else { broadcast({ t: 'song', title: '' }); }
  }
  function addQueue(song) {
    if (!cur) { play(song); return; }
    queue.push(song); store.set('queue', queue); renderLists(); toast('Ajouté à la file : ' + (song.title || 'vidéo'));
  }
  function renderLists() {
    const q = $('#queue');
    q.innerHTML = queue.map((s, i) => `<li><span class="n">${i + 1}</span><div><div class="t">${esc(s.title || 'Vidéo YouTube')}</div><div class="a">${esc(s.author || '')}</div></div><div>${i ? `<button data-up="${i}" aria-label="Monter">${IC.up}</button>` : `<button data-play="${i}" aria-label="Lancer">${IC.play}</button>`}<button data-del="${i}" aria-label="Retirer">${IC.x}</button></div></li>`).join('');
    $('#qCount').textContent = queue.length ? queue.length + ' son' + (queue.length > 1 ? 's' : '') : '';
    $('#hist').innerHTML = hist.slice(0, 12).map((s, i) => `<li><span class="n">${IC.play.replace('class="i"', 'class="i" style="width:16px;height:16px"')}</span><div><div class="t">${esc(s.title || 'Vidéo YouTube')}</div><div class="a">${esc(s.author || '')}</div></div><div><button data-hq="${i}" aria-label="Ajouter à la file">+</button></div></li>`).join('');
  }
  $('#queue').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.del) queue.splice(+b.dataset.del, 1);
    if (b.dataset.up) { const i = +b.dataset.up; [queue[i - 1], queue[i]] = [queue[i], queue[i - 1]]; }
    if (b.dataset.play) { const [s] = queue.splice(+b.dataset.play, 1); store.set('queue', queue); play(s); return; }
    store.set('queue', queue); renderLists();
  });
  $('#hist').addEventListener('click', (e) => {
    const b = e.target.closest('button'); const li = e.target.closest('li'); if (!li) return;
    const idx = b ? +b.dataset.hq : [...li.parentNode.children].indexOf(li);
    const s = hist[idx]; if (!s) return;
    if (b) addQueue({ ...s }); else play({ ...s });
  });
  renderLists();

  // ---------- recherche ----------
  const results = $('#results');
  const ytId = (s) => { const m = String(s).match(/(?:youtu\.be\/|[?&]v=|shorts\/|embed\/|live\/)([\w-]{11})/); return m ? m[1] : null; };
  const isoDur = (s) => { const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(s || ''); return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0; };
  const MODE_SUFFIX = { clip: '', karaoke: ' karaoke instrumental', audio: ' audio' };

  async function searchVideos(q) {
    const key = store.get('ytkey', '');
    const qq = q + MODE_SUFFIX[mode];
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
    // Sans clé : instances publiques Invidious / Piped (dépannage, pas toujours en ligne)
    const inv = ['https://inv.nadeko.net', 'https://invidious.nerdvpn.de', 'https://yewtu.be'];
    const pip = ['https://pipedapi.kavin.rocks', 'https://pipedapi.adminforge.de'];
    for (const h of inv) {
      try {
        const r = await fetchJSON(`${h}/api/v1/search?q=${encodeURIComponent(qq)}&type=video`, 6000);
        const items = r.filter((x) => x.videoId).map((x) => ({ id: x.videoId, title: x.title, author: x.author, dur: x.lengthSeconds || 0 }));
        if (items.length) return items;
      } catch {}
    }
    for (const h of pip) {
      try {
        const r = await fetchJSON(`${h}/search?q=${encodeURIComponent(qq)}&filter=videos`, 6000);
        const items = (r.items || []).filter((x) => x.url).map((x) => ({ id: (x.url.match(/v=([\w-]{11})/) || [])[1], title: x.title, author: x.uploaderName, dur: x.duration || 0 })).filter((x) => x.id);
        if (items.length) return items;
      } catch {}
    }
    throw new Error('nokey');
  }
  function renderResults(items) {
    results.innerHTML = items.map((v, i) => `<div class="it"><div class="th"><img loading="lazy" alt="" src="https://i.ytimg.com/vi/${esc(v.id)}/mqdefault.jpg">${v.dur ? `<span>${fmtDur(v.dur)}</span>` : ''}</div><div><div class="tt">${esc(v.title)}</div><div class="au">${esc(v.author)}</div><div class="ac"><button class="go" data-go="${i}">Chanter</button><button data-add="${i}">+ File</button></div></div></div>`).join('');
    results._items = items;
  }
  results.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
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
        ? `<div class="note"><b>Ajoute ta clé YouTube gratuite</b> pour chercher dans tout YouTube (2 minutes, une seule fois). En attendant, colle un lien YouTube dans la barre.<div style="margin-top:10px"><button class="btn hot" data-open-settings>Ajouter ma clé</button></div></div>`
        : `<div class="note">La recherche a échoué (${esc(err.message)}). Vérifie ta clé YouTube dans les réglages, ou colle un lien.<div style="margin-top:10px"><button class="btn" data-open-settings>Réglages</button></div></div>`;
    }
  });
  results.addEventListener('click', (e) => { if (e.target.closest('[data-open-settings]')) openSettings(); });
  const seg = $('#modeSeg');
  const paintSeg = () => seg.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.dataset.mode === mode));
  seg.addEventListener('click', (e) => { const c = e.target.closest('[data-mode]'); if (!c) return; mode = c.dataset.mode; store.set('mode', mode); paintSeg(); if ($('#sInput').value.trim()) $('#sForm').requestSubmit(); });
  paintSeg();

  // ---------- contrôles ----------
  const setOffset = (v) => { if (!cur) return; cur.offset = Math.round(v * 10) / 10; store.set('off.' + cur.id, cur.offset); Ly.disp = -2; renderNow(); };
  $('#offM').addEventListener('click', () => setOffset((cur?.offset || 0) - 0.2));
  $('#offP').addEventListener('click', () => setOffset((cur?.offset || 0) + 0.2));
  $('#bSync').addEventListener('click', () => {
    if (!cur || !Ly.lines) { toast('Lance un son avec des paroles synchronisées'); return; }
    const L = Ly.lines[Math.max(0, Ly.disp)]; if (!L) return;
    setOffset(now() - L.t); toast('Paroles calées sur « ' + L.text.slice(0, 28) + (L.text.length > 28 ? '… »' : ' »'));
  });
  $('#bSize').addEventListener('click', () => { fsIdx = (fsIdx + 1) % SIZES.length; store.set('fsIdx', fsIdx); stage.style.setProperty('--fs', SIZES[fsIdx] + 'cqw'); requestAnimationFrame(measure); });
  $('#bNext').addEventListener('click', () => next(false));
  const isFull = () => document.fullscreenElement === stage || document.webkitFullscreenElement === stage || stage.classList.contains('full');
  $('#bFull').addEventListener('click', async () => {
    const rf = stage.requestFullscreen || stage.webkitRequestFullscreen;
    try { if (rf) { await rf.call(stage); } else throw 0; } catch { stage.classList.add('full'); }
    try { await screen.orientation.lock('landscape'); } catch {}
  });
  $('#bExitFull').addEventListener('click', () => {
    if (document.fullscreenElement || document.webkitFullscreenElement) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    stage.classList.remove('full');
  });
  const refit = () => setTimeout(() => { Ly.disp = -2; }, 120);
  document.addEventListener('fullscreenchange', refit); document.addEventListener('webkitfullscreenchange', refit);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && stage.classList.contains('full') && !closeSheet) stage.classList.remove('full'); });

  // ---------- feuille tempo & tonalité ----------
  $('#bTempo').addEventListener('click', () => {
    if (!cur) { toast('Lance d\'abord un son'); return; }
    const el = document.createElement('div');
    const keyOpts = ['<option value="auto">Auto : détectée en chantant</option>']
      .concat(['maj', 'min'].flatMap((mode) => NOTES.map((n, k) => `<option value="${k}:${mode}">${n} ${mode === 'maj' ? 'majeur' : 'mineur'}</option>`))).join('');
    el.innerHTML = `
      <div class="two">
        <div class="card" style="background:var(--panel2)">
          <h3>Tempo</h3>
          <div class="tempo-big" data-bpm>—</div>
          <div class="muted small" style="margin:4px 0 12px">Tape en rythme sur le temps, 4 fois ou plus. La touche T marche aussi.</div>
          <button class="btn hot tapbtn" data-tap>TAP</button>
          <div class="seg"><button class="chip" data-b="-1">−1</button><button class="chip" data-b="+1">+1</button><button class="chip" data-b="/2">÷2</button><button class="chip" data-b="*2">×2</button><button class="chip" data-b="0">Effacer</button></div>
        </div>
        <div class="card" style="background:var(--panel2)">
          <h3>Tonalité</h3>
          <div class="tempo-big" data-key style="font-size:clamp(24px,6vw,34px)">—</div>
          <div class="muted small" data-ksrc style="margin:6px 0 12px"></div>
          <select data-ksel aria-label="Tonalité du son">${keyOpts}</select>
          <div class="muted small" style="margin-top:10px">L'autotune des micros réglés sur « Auto » suit cette tonalité, et leur écho suit le tempo.</div>
        </div>
      </div>
      <p class="muted small">Tempo et tonalité sont mémorisés pour ce clip. Si l'appli confond majeur et mineur relatifs (La mineur / Do majeur), pas grave : ce sont les mêmes notes pour l'autotune.</p>`;
    tempoView = () => {
      el.querySelector('[data-bpm]').textContent = song.bpm ? fmtBpm(song.bpm) : '—';
      el.querySelector('[data-key]').textContent = song.key ? keyName(song.key) : 'En écoute…';
      const tot = song.hist.reduce((a, b) => a + b, 0);
      el.querySelector('[data-ksrc]').textContent = song.keyManual ? 'Choisie à la main' : song.key ? 'Détectée à partir des voix' : (tot ? 'Analyse des voix en cours…' : 'Chante quelques phrases au micro');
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
  document.addEventListener('keydown', (e) => {
    if ((e.key === 't' || e.key === 'T') && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && cur) { e.preventDefault(); hostTap(); }
  });

  // ---------- feuille paroles ----------
  $('#bLyrics').addEventListener('click', () => {
    const el = document.createElement('div');
    const q0 = cur ? guessQuery(cur) : '';
    el.innerHTML = `
      <div class="field" style="margin-top:0"><label>Afficher les paroles sur le clip</label>
        <div class="seg" style="margin:0"><button class="chip ${lyrBox.classList.contains('hide') ? '' : 'on'}" data-vis="1">Oui</button><button class="chip ${lyrBox.classList.contains('hide') ? 'on' : ''}" data-vis="0">Non</button>
        <button class="chip ${store.get('ball', true) ? 'on' : ''}" data-ball>Boule</button></div></div>
      <form class="sform" data-lq><input type="search" value="${esc(q0)}" placeholder="Artiste titre" aria-label="Chercher des paroles"><button class="btn hot">Chercher</button></form>
      <div class="lyrlist" data-list></div>
      ${Ly.plain && !Ly.lines ? `<div class="field"><label>Paroles (non synchronisées)</label><textarea readonly>${esc(Ly.plain)}</textarea></div>` : ''}
      <details style="margin-top:14px"><summary class="small" style="cursor:pointer;font-weight:700">Coller mes propres paroles synchronisées (.lrc)</summary>
        <div class="field"><textarea data-lrc placeholder="[00:12.30] Première ligne&#10;[00:15.80] Deuxième ligne"></textarea><button class="btn" data-apply>Utiliser ces paroles</button></div></details>
      <p class="muted small">Astuce : si les paroles sont en avance ou en retard, appuie sur « Caler » pile au moment où la ligne affichée commence. Le réglage est mémorisé pour ce clip.</p>`;
    const list = el.querySelector('[data-list]');
    const paint = (arr) => {
      list.innerHTML = arr.length ? arr.slice(0, 20).map((r, i) => `<button data-i="${i}" class="${Ly.info && Ly.info.id === r.id ? 'on' : ''}">${esc(r.artistName)} – ${esc(r.trackName)}<small>${r.syncedLyrics ? 'Synchronisées' : r.plainLyrics ? 'Texte seul' : 'Instrumental'} · ${fmtDur(r.duration)}${r.albumName ? ' · ' + esc(r.albumName) : ''}</small></button>`).join('') : '<div class="note">Aucun résultat pour l\'instant.</div>';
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
      if (b.dataset.i !== undefined) { if (!cur) { toast('Lance d\'abord un son'); return; } applyLyr(cur, list._arr[+b.dataset.i]); paint(list._arr); toast('Paroles changées'); }
      if (b.dataset.vis !== undefined) { lyrBox.classList.toggle('hide', b.dataset.vis === '0'); el.querySelectorAll('[data-vis]').forEach((c) => c.classList.toggle('on', c === b)); }
      if (b.hasAttribute('data-ball')) { const v = !store.get('ball', true); store.set('ball', v); b.classList.toggle('on', v); }
      if (b.hasAttribute('data-apply')) { if (!cur) { toast('Lance d\'abord un son'); return; } if (applyCustomLRC(el.querySelector('[data-lrc]').value)) closeSheet && closeSheet(); }
    });
    openSheet('Paroles', el);
  });

  // ---------- réglages ----------
  function openSettings() {
    const el = document.createElement('div');
    el.innerHTML = `
      <div class="field" style="margin-top:0"><label for="kIn">Clé API YouTube (gratuite)</label>
        <div class="sform"><input type="password" id="kIn" placeholder="AIza…" value="${esc(store.get('ytkey', ''))}" autocomplete="off"><button class="btn hot" data-save>OK</button></div>
        <div class="muted small">Elle reste sur cet appareil. Elle sert uniquement à chercher dans YouTube.</div></div>
      <div class="note"><b>Obtenir ta clé en 2 minutes</b>
        <ol class="steps">
          <li>Va sur <a href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noopener">console.cloud.google.com</a> avec ton compte Google et crée un projet (nom au choix).</li>
          <li>Active « YouTube Data API v3 ».</li>
          <li>Menu « Identifiants » → « Créer des identifiants » → « Clé API ».</li>
          <li>Colle la clé ici. Conseil : restreins-la à l'adresse de ton site (référents HTTP).</li>
        </ol>
        Quota gratuit : environ 100 recherches par jour.</div>
      <div class="field"><label>Données</label><div class="seg" style="margin:0"><button class="chip" data-clear="hist">Vider l'historique</button><button class="chip" data-clear="queue">Vider la file</button></div></div>
      <p class="muted small">Karaokay · vidéos YouTube, paroles LRCLIB (lrclib.net), micros en WebRTC. Pour l'installer : Safari → Partager → « Sur l'écran d'accueil » ; Chrome → menu ⋮ → « Installer l'application ».</p>`;
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-save')) { store.set('ytkey', el.querySelector('#kIn').value.trim()); toast('Clé enregistrée'); closeSheet && closeSheet(); if ($('#sInput').value.trim()) $('#sForm').requestSubmit(); }
      if (b.dataset.clear === 'hist') { hist = []; store.set('hist', hist); renderLists(); toast('Historique vidé'); }
      if (b.dataset.clear === 'queue') { queue = []; store.set('queue', queue); renderLists(); toast('File vidée'); }
    });
    openSheet('Réglages', el);
  }
  $('#bSettings').addEventListener('click', openSettings);

  // =================== salle des micros (WebRTC) ===================
  const room = { peer: null, code: null, ctx: null, bus: null, master: null, rev: null, worklet: false, mics: new Map(), el: null, retry: null };
  micsActiveFn = () => room.mics.size > 0;

  async function ensureAudio() {
    if (room.ctx) { if (room.ctx.state === 'suspended') try { await room.ctx.resume(); } catch {} return room.ctx; }
    const ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    room.ctx = ctx;
    room.bus = ctx.createGain();
    room.master = ctx.createGain(); room.master.gain.value = store.get('voiceVol', 1);
    const lim = ctx.createDynamicsCompressor(); lim.threshold.value = -3; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.1; lim.knee.value = 0;
    room.bus.connect(room.master); room.master.connect(lim); lim.connect(ctx.destination);
    // réverbe : réponse impulsionnelle synthétique
    const len = Math.floor(ctx.sampleRate * 2.6), ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) { const t = i / ctx.sampleRate; d[i] = t < 0.018 ? 0 : (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2) * Math.exp(-t * 1.1); } }
    room.rev = ctx.createConvolver(); room.rev.buffer = ir;
    const revOut = ctx.createGain(); revOut.gain.value = 0.85; room.rev.connect(revOut); revOut.connect(room.master);
    try { await ctx.audioWorklet.addModule('autotune-worklet.js'); room.worklet = true; } catch { room.worklet = false; }
    if (ctx.state === 'suspended') try { await ctx.resume(); } catch {}
    return ctx;
  }

  function makeChain(src, mic) {
    const ctx = room.ctx;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 100; hp.Q.value = 0.7;
    const pres = ctx.createBiquadFilter(); pres.type = 'peaking'; pres.frequency.value = 3800; pres.gain.value = 3; pres.Q.value = 0.9;
    let tune = null;
    if (room.worklet) { try { tune = new AudioWorkletNode(ctx, 'mo-autotune', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] }); } catch { tune = null; } }
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -24; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.16; comp.knee.value = 8;
    const vol = ctx.createGain(), an = ctx.createAnalyser(); an.fftSize = 512;
    const revSend = ctx.createGain(), delSend = ctx.createGain(), dly = ctx.createDelay(1.5), fb = ctx.createGain(), dlp = ctx.createBiquadFilter();
    dly.delayTime.value = 0.34; dlp.type = 'lowpass'; dlp.frequency.value = 3200;
    src.connect(hp); hp.connect(pres);
    if (tune) {
      pres.connect(tune); tune.connect(comp);
      tune.port.onmessage = (e) => { if (e.data && e.data.t === 'pc' && !(mic && mic.muted)) learnKey(e.data.h); };
    } else pres.connect(comp);
    comp.connect(an); comp.connect(vol); vol.connect(room.bus);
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
      level() { an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; return clamp(Math.sqrt(s / buf.length) * 4.5, 0, 1); },
      stop() { try { src.disconnect(); vol.disconnect(); dlp.disconnect(); fb.disconnect(); } catch {} },
    };
  }

  // ---------- tonalité & tempo du son en cours ----------
  // song.key = { k: 0-11, mode: 'maj'|'min' } · song.bpm = nombre · keyManual = choisie à la main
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
    if (total < 350) return;                                // ~4 s de notes chantées avant de décider
    const e = estimateKey(song.hist);
    if (!e || e.r < 0.45) return;
    const same = song.key && song.key.k === e.k && song.key.mode === e.mode;
    if (same) { song.score = e.r; return; }
    if (song.key && song.score && e.r < song.score + 0.05 && total < 3000) return;   // évite de changer d'avis trop vite
    if (song.key && song.score && e.r < song.score + 0.02) return;
    song.key = { k: e.k, mode: e.mode }; song.score = e.r;
    store.set('key.' + song.id, { k: e.k, mode: e.mode });
    metaChanged();
  }
  function setSongKey(v) {                                  // v = 'auto' | 'k:mode'
    if (!song.id) return;
    if (v === 'auto') { song.keyManual = false; song.key = null; song.hist = new Array(12).fill(0); song.score = 0; store.set('key.' + song.id, null); }
    else { const [k, mode] = v.split(':'); song.key = { k: +k, mode }; song.keyManual = true; store.set('key.' + song.id, { k: +k, mode, manual: true }); }
    metaChanged();
  }
  function setBpm(v) {
    if (!song.id) { toast('Lance d\'abord un son'); return; }
    v = v ? Math.round(clamp(v, 40, 240) * 2) / 2 : 0;
    song.bpm = v; store.set('bpm.' + song.id, v); metaChanged();
  }
  const metaMsg = () => ({ t: 'meta', key: song.key ? keyName(song.key) + (song.keyManual ? '' : ' (auto)') : '', bpm: song.bpm || 0 });
  function metaChanged() {
    for (const m of room.mics.values()) { m.chain && m.chain.set(m.fx, m.muted); }
    const msg = metaMsg(); broadcast(msg);
    const info = metaInfo();
    for (const m of room.mics.values()) m.panel && m.panel.setInfo(info);
    const lbl = $('#tempoLbl');
    if (lbl) lbl.textContent = (song.bpm ? fmtBpm(song.bpm) + ' BPM' : 'Tempo') + ' · ' + (song.key ? keyName(song.key) : 'Tonalité auto');
    if (tempoView) tempoView();
  }
  function metaInfo() { const msg = metaMsg(); return [msg.key ? 'Tonalité : ' + msg.key : 'Tonalité : en écoute des voix…', msg.bpm ? fmtBpm(msg.bpm) + ' BPM' : 'tempo : à taper'].join(' · '); }
  let tempoView = null;
  const hostTap = makeTapper((b) => setBpm(b));

  function getMic(id) {
    let m = room.mics.get(id);
    if (!m) { m = { id, name: 'Micro', fx: defFx(), muted: false, conn: null, call: null, chain: null, audioEl: null, stream: null }; room.mics.set(id, m); }
    return m;
  }
  function attachStream(m, stream) {
    if (m.chain) m.chain.stop();
    m.stream = stream;
    // Chrome : un flux WebRTC distant doit être "joué" pour alimenter Web Audio
    try { m.audioEl = new Audio(); m.audioEl.muted = true; m.audioEl.srcObject = stream; m.audioEl.play().catch(() => {}); } catch {}
    m.chain = makeChain(room.ctx.createMediaStreamSource(stream), m);
    m.chain.set(m.fx, m.muted);
    renderMics(); updateCount();
    toast(m.name + ' est branché');
    keepAwake();
  }
  function removeMic(id) {
    const m = room.mics.get(id); if (!m) return;
    m.chain && m.chain.stop();
    try { m.audioEl && (m.audioEl.srcObject = null); } catch {}
    try { m.call && m.call.close(); } catch {}
    try { m.conn && m.conn.close(); } catch {}
    m.stream && id === 'local' && m.stream.getTracks().forEach((t) => t.stop());
    room.mics.delete(id); renderMics(); updateCount();
  }
  function updateCount() { const n = [...room.mics.values()].filter((m) => m.chain).length; const b = $('#micCount'); b.hidden = !n; b.textContent = n; }
  function broadcast(msg) { for (const m of room.mics.values()) { try { if (m.conn && m.conn.open) m.conn.send(msg); } catch {} } }
  broadcastFn = broadcast;

  function newCode() { let c = ''; const a = new Uint32Array(5); crypto.getRandomValues(a); for (const v of a) c += CODE_CHARS[v % CODE_CHARS.length]; return c; }
  function openRoom() {
    if (room.peer && !room.peer.destroyed) return;
    if (typeof Peer === 'undefined') { setRoomStatus('Module réseau (PeerJS) non chargé : vérifie la connexion', 'err'); return; }
    room.code = room.code || store.get('room', '') || newCode();
    store.set('room', room.code);
    setRoomStatus('Ouverture de la salle…');
    const peer = new Peer(PEER_PREFIX + room.code, { debug: 0 });
    room.peer = peer;
    peer.on('open', () => { setRoomStatus('Salle ouverte · en attente de micros', 'ok'); paintRoom(); });
    peer.on('error', (e) => {
      if (e.type === 'unavailable-id') { room.code = newCode(); store.set('room', room.code); try { peer.destroy(); } catch {} room.peer = null; setTimeout(openRoom, 300); return; }
      if (e.type === 'peer-unavailable') return;
      setRoomStatus('Réseau : ' + e.type + ' · nouvel essai', 'err');
      clearTimeout(room.retry); room.retry = setTimeout(() => { try { peer.destroy(); } catch {} room.peer = null; openRoom(); }, 4000);
    });
    peer.on('disconnected', () => { setRoomStatus('Reconnexion au serveur…'); setTimeout(() => { try { if (!peer.destroyed) peer.reconnect(); } catch {} }, 1500); });
    peer.on('connection', (conn) => {
      const m = getMic(conn.peer); m.conn = conn;
      if (conn.metadata && conn.metadata.name) m.name = String(conn.metadata.name).slice(0, 20);
      conn.on('open', () => {
        renderMics();
        conn.send({ t: 'song', title: cur ? cur.title : '' });
        conn.send(metaMsg());
        const L = Ly.lines && Ly.lines[Ly.disp];
        if (L) conn.send({ t: 'line', c: L.text, n: (Ly.lines[Ly.disp + 1] || {}).text || '' });
      });
      conn.on('data', (d) => onMicData(m, d));
      conn.on('close', () => removeMic(conn.peer));
      conn.on('error', () => removeMic(conn.peer));
    });
    peer.on('call', async (call) => {
      const m = getMic(call.peer); m.call = call;
      if (call.metadata && call.metadata.name) m.name = String(call.metadata.name).slice(0, 20);
      await ensureAudio();
      call.answer();
      call.on('stream', (s) => attachStream(m, s));
      call.on('close', () => removeMic(call.peer));
      call.on('error', () => removeMic(call.peer));
    });
  }
  function onMicData(m, d) {
    if (!d || typeof d !== 'object') return;
    if (d.t === 'hi') { m.name = String(d.name || 'Micro').slice(0, 20); if (d.fx) Object.assign(m.fx, sanitizeFx(d.fx)); m.muted = !!d.muted; }
    if (d.t === 'fx' && d.fx) Object.assign(m.fx, sanitizeFx(d.fx));
    if (d.t === 'mute') m.muted = !!d.v;
    if (d.t === 'bpm' && typeof d.v === 'number' && isFinite(d.v)) setBpm(d.v);
    m.chain && m.chain.set(m.fx, m.muted);
    if (m.panel) m.panel.sync(m.fx);
    if (d.t === 'hi' || d.t === 'mute') renderMics();
  }
  function sanitizeFx(f) {
    const o = {};
    for (const k of ['vol', 'rev', 'dly', 'tune']) if (typeof f[k] === 'number' && isFinite(f[k])) o[k] = clamp(f[k], 0, k === 'vol' ? 1.6 : 1);
    if (typeof f.key === 'number' || typeof f.key === 'string') o.key = clamp(parseInt(f.key, 10) || 0, 0, 11);
    if (f.key === 'auto') o.key = 'auto';
    if (['auto', 'chrom', 'maj', 'min'].includes(f.scale)) o.scale = f.scale;
    if (DIVS[f.div]) o.div = f.div;
    if (typeof f.preset === 'string') o.preset = f.preset.slice(0, 12);
    return o;
  }

  let roomStatus = ['Salle fermée', ''];
  function setRoomStatus(t, c) { roomStatus = [t, c || '']; const s = room.el && room.el.querySelector('#rStatus'); if (s) { s.className = 'status ' + roomStatus[1]; s.lastElementChild.textContent = t; } }
  function micUrl() { return location.origin + location.pathname + '?mic=' + (room.code || ''); }
  function paintRoom() {
    if (!room.el) return;
    room.el.querySelector('.code').textContent = room.code || '·····';
    room.el.querySelector('.link').textContent = micUrl();
    const q = room.el.querySelector('#qr'); q.innerHTML = '';
    if (room.code && typeof QRCode !== 'undefined') { try { new QRCode(q, { text: micUrl(), width: 148, height: 148, colorDark: '#0b0a10', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M }); } catch {} }
    else q.textContent = 'QR indisponible';
  }
  function renderMics() {
    if (!room.el) return;
    const box = room.el.querySelector('.mics'); box.innerHTML = '';
    const list = [...room.mics.values()];
    if (!list.length) { box.innerHTML = '<div class="note">Aucun micro pour l\'instant. Scanne le QR code avec un téléphone connecté au même wifi (la 4G marche aussi).</div>'; return; }
    for (const m of list) {
      const c = document.createElement('div'); c.className = 'mc';
      c.innerHTML = `<div class="mc-h"><b></b><span class="small muted">${m.chain ? (m.muted ? 'coupé' : 'en direct') : 'connexion…'}</span><button class="btn ico" data-mute aria-label="Couper">${m.muted ? IC.micOff : IC.mic}</button><button class="btn ico ghost" data-kick aria-label="Retirer">${IC.x}</button></div><div class="meter"><i></i></div>`;
      c.querySelector('b').textContent = m.name;
      m.meterEl = c.querySelector('.meter i');
      m.panel = fxPanel(m.fx, () => { m.chain && m.chain.set(m.fx, m.muted); try { m.conn && m.conn.open && m.conn.send({ t: 'fx', fx: m.fx }); } catch {} });
      m.panel.setInfo(metaInfo());
      c.appendChild(m.panel);
      c.addEventListener('click', (e) => {
        if (e.target.closest('[data-mute]')) { m.muted = !m.muted; m.chain && m.chain.set(m.fx, m.muted); try { m.conn && m.conn.send({ t: 'mute', v: m.muted }); } catch {} renderMics(); }
        if (e.target.closest('[data-kick]')) { try { m.conn && m.conn.send({ t: 'kick' }); } catch {} setTimeout(() => removeMic(m.id), 150); }
      });
      box.appendChild(c);
    }
  }
  function meterLoop() {
    if (!room.el || !room.el.isConnected) return;
    for (const m of room.mics.values()) if (m.chain && m.meterEl) m.meterEl.style.width = (m.muted ? 0 : m.chain.level() * 100).toFixed(1) + '%';
    requestAnimationFrame(meterLoop);
  }

  // la salle se rouvre toute seule avec le même code ; l'audio démarre au premier toucher
  if (store.get('roomOn', false)) setTimeout(openRoom, 600);
  document.addEventListener('pointerdown', () => { if (room.ctx) { if (room.ctx.state === 'suspended') room.ctx.resume().catch(() => {}); } else if (store.get('roomOn', false)) ensureAudio(); }, true);

  $('#bMics').addEventListener('click', async () => {
    store.set('roomOn', true);
    await ensureAudio();
    openRoom();
    const el = document.createElement('div');
    el.innerHTML = `
      <div class="room">
        <div id="qr"></div>
        <div>
          <div class="muted small" style="font-weight:700">Code de la salle</div>
          <div class="code"></div>
          <div class="link"></div>
          <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><button class="btn" data-copy>${IC.copy}Copier le lien</button><span class="status" id="rStatus"><i></i><span></span></span></div>
        </div>
      </div>
      <p class="muted small" style="margin:12px 0 0">Scanne avec l'appareil photo du téléphone : il devient un micro, et ta voix sort ici, avec ses effets. Branche cet appareil sur une enceinte pour que ça sonne.</p>
      <div class="mics"></div>
      <div class="field"><label>Volume général des voix</label><input type="range" min="0" max="1.5" step="0.01" data-vv value="${store.get('voiceVol', 1)}"></div>
      <div class="seg"><button class="chip" data-local>${room.mics.has('local') ? 'Couper le micro de cet appareil' : 'Utiliser aussi le micro de cet appareil'}</button><button class="chip" data-newcode>Nouveau code</button><button class="chip" data-join>Ce téléphone = un micro</button></div>`;
    room.el = el;
    setRoomStatus(...roomStatus);
    paintRoom(); renderMics();
    el.addEventListener('input', (e) => { if (e.target.hasAttribute('data-vv')) { room.master.gain.value = +e.target.value; store.set('voiceVol', +e.target.value); } });
    el.addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-copy')) { try { await navigator.clipboard.writeText(micUrl()); toast('Lien copié'); } catch { toast(micUrl()); } }
      if (b.hasAttribute('data-newcode')) { for (const id of [...room.mics.keys()]) if (id !== 'local') removeMic(id); try { room.peer && room.peer.destroy(); } catch {} room.peer = null; room.code = newCode(); store.set('room', room.code); openRoom(); paintRoom(); }
      if (b.hasAttribute('data-join')) { location.href = location.pathname + '?mic=' + (store.get('lastCode', '') || ''); }
      if (b.hasAttribute('data-local')) {
        if (room.mics.has('local')) { removeMic('local'); b.textContent = 'Utiliser aussi le micro de cet appareil'; return; }
        try {
          const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
          const m = getMic('local'); m.name = 'Micro de cet appareil'; m.stream = s;
          m.chain = makeChain(room.ctx.createMediaStreamSource(s), m); m.chain.set(m.fx, m.muted);
          renderMics(); updateCount(); b.textContent = 'Couper le micro de cet appareil';
        } catch { toast('Micro refusé ou indisponible'); }
      }
    });
    openSheet('Micros', el, () => { room.el = null; for (const m of room.mics.values()) { m.panel = null; m.meterEl = null; } });
    requestAnimationFrame(meterLoop);
  });

  renderNow();
}

// liens tardifs (définis dans startHost)
let broadcastFn = () => {};
let micsActiveFn = () => false;
function broadcast(m) { broadcastFn(m); }
function micsActive() { return micsActiveFn(); }

// ---------- démarrage ----------
const introP = runIntro();
if (MIC_CODE || params.has('mic')) startMicMode(); else startHost();
introP.then(() => {});
}
