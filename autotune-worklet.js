// Karaokay — autotune temps réel (détection YIN + pitch-shift à double tête de lecture)
const SCALES = {
  chrom: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  maj: [0, 2, 4, 5, 7, 9, 11],
  min: [0, 2, 3, 5, 7, 8, 10],
};

class MoAutotune extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sr = sampleRate;
    this.N = 16384;                      // tampon circulaire (puissance de 2)
    this.buf = new Float32Array(this.N);
    this.w = 0;
    this.L = Math.round(this.sr * 0.018); // fenêtre de grain ~18 ms (retard moyen ≈ 9 ms, seulement quand l'autotune est actif)
    this.ph = 0;
    this.ratio = 1;
    this.A = new Float32Array(1024);     // signal d'analyse décimé (sr/2)
    this.aw = 0; this.half = 0; this.prev = 0; this.cnt = 0;
    this.x = new Float32Array(1024);
    this.d = new Float32Array(512);
    this.strength = 0; this.key = 0; this.scale = 'chrom';
    this.note = null;
    this.learn = true;                   // apprend la tonalité à partir des notes chantées
    this.h = new Float32Array(12); this.frames = 0;
    this.port.onmessage = (e) => {
      const m = e.data || {};
      if (typeof m.strength === 'number') this.strength = Math.max(0, Math.min(1, m.strength));
      if (typeof m.key === 'number') this.key = ((m.key % 12) + 12) % 12;
      if (m.scale && SCALES[m.scale]) this.scale = m.scale;
      if (typeof m.learn === 'boolean') this.learn = m.learn;
    };
  }

  detect() {
    const sr2 = this.sr / 2, W = 512;
    const maxT = Math.min(380, Math.floor(sr2 / 70));
    const minT = Math.max(2, Math.floor(sr2 / 1000));
    const n = W + maxT + 1, x = this.x, A = this.A;
    let idx = (this.aw - n + 4096) & 1023, e = 0;
    for (let i = 0; i < n; i++) { x[i] = A[idx]; idx = (idx + 1) & 1023; }
    for (let i = 0; i < W; i++) e += x[i] * x[i];
    if (e / W < 2e-5) return 0;          // trop faible : pas de voix
    const d = this.d; d[0] = 1;
    let run = 0;
    for (let t = 1; t <= maxT; t++) {
      let s = 0;
      for (let i = 0; i < W; i++) { const v = x[i] - x[i + t]; s += v * v; }
      run += s;
      d[t] = run > 0 ? (s * t) / run : 1;
    }
    let tau = -1;
    for (let t = minT; t < maxT; t++) {
      if (d[t] < 0.18) { while (t + 1 < maxT && d[t + 1] < d[t]) t++; tau = t; break; }
    }
    if (tau < 0) return 0;
    const a = d[tau - 1], b = d[tau], c = d[tau + 1];
    const den = a + c - 2 * b;
    const shift = den !== 0 ? (a - c) / (2 * den) : 0;
    return sr2 / (tau + Math.max(-1, Math.min(1, shift)));
  }

  target(midi) {
    const set = SCALES[this.scale];
    if (this.note !== null && Math.abs(midi - this.note) < 0.62) {
      const pc = (((this.note - this.key) % 12) + 12) % 12;
      if (set.includes(pc)) return this.note;           // hystérésis
    }
    const r = Math.round(midi);
    let best = r, bd = 99;
    for (let n = r - 3; n <= r + 3; n++) {
      const pc = (((n - this.key) % 12) + 12) % 12;
      if (set.includes(pc) && Math.abs(n - midi) < bd) { bd = Math.abs(n - midi); best = n; }
    }
    this.note = best;
    return best;
  }

  collect(f) {
    if (f >= 70 && f <= 1100) {
      const midi = 69 + 12 * Math.log2(f / 440), r = Math.round(midi);
      if (Math.abs(midi - r) < 0.4) this.h[((r % 12) + 12) % 12] += 1; // notes tenues et justes seulement
    }
    if (++this.frames >= 94) {                                       // ~1 s
      let sum = 0; for (let i = 0; i < 12; i++) sum += this.h[i];
      if (sum > 0) this.port.postMessage({ t: 'pc', h: Array.from(this.h) });
      this.h.fill(0); this.frames = 0;
    }
  }

  update(f) {
    const s = this.strength;
    if (!f || f < 60 || f > 1100) { this.ratio += (1 - this.ratio) * 0.25; this.note = null; return; }
    const midi = 69 + 12 * Math.log2(f / 440);
    const diff = this.target(midi) - midi;
    const want = Math.pow(2, (diff * Math.min(1, s * 1.25)) / 12);
    const a = s >= 0.95 ? 1 : 0.12 + 0.55 * s;
    this.ratio += (want - this.ratio) * a;
  }

  read(delay) {
    const N1 = this.N - 1;
    const pos = this.w - delay;
    const i0 = Math.floor(pos);
    const fr = pos - i0;
    const a = this.buf[i0 & N1], b = this.buf[(i0 + 1) & N1];
    return a + (b - a) * fr;
  }

  process(inputs, outputs) {
    const out = outputs[0] && outputs[0][0];
    if (!out) return true;
    const inp = inputs[0] && inputs[0][0];
    if (!inp) { out.fill(0); return true; }
    const N1 = this.N - 1, L = this.L;
    const bypass = this.strength <= 0.001 && Math.abs(this.ratio - 1) < 1e-3;
    for (let i = 0; i < inp.length; i++) {
      const v = inp[i];
      this.buf[this.w] = v;
      if (this.half) { this.A[this.aw] = (v + this.prev) * 0.5; this.aw = (this.aw + 1) & 1023; }
      this.half ^= 1; this.prev = v;
      if (bypass) {
        out[i] = v;
      } else {
        this.ph += (1 - this.ratio) / L;
        if (this.ph >= 1) this.ph -= 1; else if (this.ph < 0) this.ph += 1;
        const p2 = (this.ph + 0.5) % 1;
        const gA = Math.sin(Math.PI * this.ph) ** 2;
        out[i] = gA * this.read(this.ph * L + 2) + (1 - gA) * this.read(p2 * L + 2);
      }
      this.w = (this.w + 1) & N1;
    }
    const tuning = this.strength > 0.001;
    if (tuning || this.learn) {
      this.cnt += inp.length;
      if (this.cnt >= 512) {
        this.cnt = 0;
        const f = this.detect();
        if (this.learn) this.collect(f);
        if (tuning) this.update(f);
      }
    }
    if (!tuning) this.ratio += (1 - this.ratio) * 0.5;
    return true;
  }
}

registerProcessor('mo-autotune', MoAutotune);
