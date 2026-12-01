// Karaokay — transport de la voix « direct » (sans le tampon des appels WebRTC)
// kk-capture : côté téléphone, découpe la voix en paquets de 128 échantillons (≈ 2,7 ms) en 16 bits.
// kk-player  : côté jeu, rejoue les paquets avec une réserve minimale qui s'adapte au wifi.

class KKCapture extends AudioWorkletProcessor {
  constructor() { super(); this.N = 128; this.buf = new Float32Array(128); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.buf[this.n++] = ch[i];
      if (this.n === this.N) {
        const out = new Int16Array(this.N);
        for (let j = 0; j < this.N; j++) { const v = this.buf[j]; out[j] = (v < -1 ? -1 : v > 1 ? 1 : v) * 32767; }
        this.port.postMessage(out.buffer, [out.buffer]);
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('kk-capture', KKCapture);

class KKPlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.q = []; this.cur = null; this.ip = 0; this.qs = 0;
    this.P = 128;
    this.target = 4 * 128;          // réserve visée (≈ 10 ms au départ), ajustée selon le wifi
    this.started = false; this.last = 0; this.ratio = 1; this.acc = 0;
    this.calm = 0; this.rep = 0;
    this.port.onmessage = (e) => {
      const d = e.data; if (!d || !d.pcm) return;
      if (d.sr) this.ratio = d.sr / sampleRate;
      const a = new Int16Array(d.pcm);
      this.q.push(a); this.qs += a.length;
      // trop de retard accumulé : on rattrape en jetant les paquets les plus anciens
      while (this.qs > this.target + 4 * this.P && this.q.length > 1) { const x = this.q.shift(); this.qs -= x.length; }
    };
  }
  process(_, outputs) {
    const out = outputs[0] && outputs[0][0];
    if (!out) return true;
    if (!this.started) {
      if (this.qs >= this.target) this.started = true;
      else { for (let i = 0; i < out.length; i++) { this.last *= 0.92; out[i] = this.last; } return true; }
    }
    let under = false;
    for (let i = 0; i < out.length; i++) {
      if (!this.cur || this.ip >= this.cur.length) {
        this.cur = this.q.shift() || null; this.ip = 0;
        if (this.cur) this.qs -= this.cur.length;
      }
      if (!this.cur) { under = true; this.last *= 0.92; out[i] = this.last; continue; }
      const s = this.cur[this.ip] / 32768;
      out[i] = s; this.last = s;
      this.acc += this.ratio;
      while (this.acc >= 1) { this.acc -= 1; this.ip++; }
    }
    if (under) {                                       // coupure : on reconstitue un peu plus de réserve
      this.started = false; this.calm = 0;
      this.target = Math.min(this.target + this.P, 14 * this.P);
    } else if (++this.calm > 750) {                     // ≈ 2 s sans coupure : on réduit la réserve
      this.calm = 0; this.target = Math.max(3 * this.P, this.target - this.P / 2);
    }
    if (++this.rep >= 128) { this.rep = 0; this.port.postMessage({ lvl: this.qs + (this.cur ? this.cur.length - this.ip : 0) }); }
    return true;
  }
}
registerProcessor('kk-player', KKPlayer);
