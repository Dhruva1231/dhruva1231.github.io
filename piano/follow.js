/*
 * Piano Follow: audio listener + score follower.
 *
 * Listener: two AnalyserNodes on the input.
 *   - small FFT (2048) every ~20 ms gives spectral flux, used for note onsets, plus RMS for silence.
 *   - large FFT (8192) gives per-semitone salience (MIDI 33..100), folded into a 12-bin chroma.
 *   At each onset it emits an observation: chroma of what got louder ("new notes") blended with
 *   chroma of what is sounding now.
 *
 * Follower: an HMM over score positions. State k = "k chord events played, event k is next".
 *   Each onset moves probability mass forward (mostly +1, sometimes stay/skip) and a small
 *   uniform jump term lets it relocate anywhere in the piece when what you play matches a
 *   different spot better. A short confirmation step stops the highlight flickering on big jumps.
 */
(function () {
'use strict';

const MIDI_LO = 33, MIDI_HI = 100, NNOTES = MIDI_HI - MIDI_LO + 1;
// Partials of a piano note expressed in semitones above the fundamental, with rough weights.
const HARMONICS = [[0, 1.0], [12, 0.55], [19, 0.35], [24, 0.25], [28, 0.15]];

function normalize(v) {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  s = Math.sqrt(s);
  if (s > 1e-12) for (let i = 0; i < v.length; i++) v[i] /= s;
  return v;
}
function dot(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }

function chromaTemplate(pitches) {
  const c = new Float64Array(12);
  for (const p of pitches) for (const [o, w] of HARMONICS) c[(((p + o) % 12) + 12) % 12] += w;
  return normalize(c);
}
/** Template in note space (MIDI_LO..MIDI_HI): fundamentals + overtones, so octave matters. */
function noteTemplate(pitches) {
  const v = new Float64Array(NNOTES);
  for (const p of pitches) for (const [o, w] of HARMONICS) {
    const i = p + o - MIDI_LO;
    if (i >= 0 && i < NNOTES) v[i] += w;
  }
  return normalize(v);
}
function foldChroma(sal) {
  const c = new Float64Array(12);
  for (let i = 0; i < NNOTES; i++) c[(MIDI_LO + i) % 12] += sal[i];
  return c;
}

class Follower {
  constructor(events) {
    this.events = events;
    this.N = events.length;
    this.S = this.N + 1;                    // states 0..N
    this.tmpl = events.map(e => chromaTemplate(e.pitches));
    this.ntmpl = events.map(e => noteTemplate(e.pitches));
    this.noteWeight = 0.7;                  // how much exact-octave matching counts vs pitch class
    this.trans = [0.17, 0.57, 0.14, 0.05, 0.02]; // stay, +1, +2, +3, +4
    this.jump = 0.05;                       // spread uniformly over all states
    this.beta = 10;                         // sharpness of the match likelihood
    this.searchHits = 2;                    // onsets in a row needed to lock on when searching
    this.lockMass = 0.3;                    // ... and how sure it must be
    this.jumpHits = 3;                      // ... to jump while already following
    this.searching = false;
    this.alpha = new Float64Array(this.S);
    this.measureStarts = [];
    let lastM = -1;
    events.forEach((e, i) => { if (e.measure !== lastM) { this.measureStarts.push(i); lastM = e.measure; } });
    this.setPosition(0);
  }

  /** Put the follower at "event k is next". */
  setPosition(k) {
    k = Math.max(0, Math.min(this.N - 1, k));
    this.alpha.fill(0.1 / this.S);
    this.alpha[k] += 0.9;
    this.displayed = k;
    this.pending = null;
    this.searching = false;
    this.lastConf = 1;
  }

  /** "I don't know where you are": spread belief over the whole piece (slight bias to the current spot)
   *  so the first few notes you play decide the position. */
  startSearch() {
    // Mostly uniform, plus a broad bump around where you were. Repeated bars sound identical on every pass,
    // so this decides which pass (verse 1 vs verse 2) you're on: the nearest one wins.
    const a = this.alpha, S = this.S, cur = this.displayed;
    let bsum = 0;
    for (let i = 0; i < S; i++) bsum += Math.exp(-Math.abs(i - cur) / 25);
    for (let i = 0; i < S; i++) a[i] = 0.75 / S + 0.25 * Math.exp(-Math.abs(i - cur) / 25) / bsum;
    this.searching = true;
    this.pending = null;
  }

  /** After a pause: you may carry on, restart a few measures back, or start somewhere else entirely. */
  resumeBoost() {
    const cur = this.displayed;
    const starts = this.measureStarts.filter(s => s <= cur && s >= cur - 60).slice(-8);
    const a = this.alpha;
    for (let i = 0; i < this.S; i++) a[i] = 0.35 * a[i] + 0.4 / this.S;   // anywhere
    const add = 0.15 / Math.max(1, starts.length);
    for (const s of starts) a[s] += add;                                     // a few measures back
    a[cur] += 0.1;                                                           // right where you stopped
    let sum = 0; for (let i = 0; i < this.S; i++) sum += a[i];
    for (let i = 0; i < this.S; i++) a[i] /= sum;
    this.searching = true;
    this.pending = null;
  }

  /** obs = { chroma: Float64Array(12), notes?: Float64Array(NNOTES) } */
  observe(obs) {
    const chroma = obs.chroma || obs, notes = obs.notes, wN = notes ? this.noteWeight : 0;
    const S = this.S, a = this.alpha, T = this.trans;
    const p = new Float64Array(S);
    const u = this.jump / S;
    for (let j = 0; j < S; j++) {
      let v = u;
      for (let d = 0; d < T.length && j - d >= 0; d++) v += T[d] * a[j - d];
      p[j] = v;
    }
    let sum = 0;
    for (let j = 0; j < S; j++) {
      const sim = j === 0 ? 0.25
        : (1 - wN) * dot(chroma, this.tmpl[j - 1]) + (wN ? wN * dot(notes, this.ntmpl[j - 1]) : 0);
      p[j] *= Math.exp(this.beta * sim);
      sum += p[j];
    }
    let best = 0, bv = -1;
    for (let j = 0; j < S; j++) {
      p[j] = Math.max(p[j] / sum, 1e-300);
      if (p[j] > bv) { bv = p[j]; best = j; }
    }
    this.alpha = p;

    // When to move the highlight:
    //  - a small step forward from where it is: immediately.
    //  - searching (just started / just resumed): as soon as the same spot wins `searchHits` onsets in a row.
    //  - mid-playing jump: the spot must win `jumpHits` onsets in a row (stops one odd chord causing a flicker).
    const next = Math.min(best, this.N - 1);
    const d = next - this.displayed;
    let jumped = false;
    let mass = 0;                                   // belief concentrated around the winner
    for (let j = Math.max(0, best - 3); j <= Math.min(S - 1, best + 3); j++) mass += p[j];
    this.lastMass = mass;
    if (!this.searching && d >= 0 && d <= 4) {
      this.displayed = next; this.pending = null;
    } else if (this.pending !== null && Math.abs(next - this.pending.at) <= 3) {
      this.pending.at = next; this.pending.hits++;
      const need = this.searching ? this.searchHits : this.jumpHits;
      if (this.pending.hits >= need && (!this.searching || mass >= this.lockMass)) {
        this.displayed = next; this.pending = null; this.searching = false; jumped = true;
      }
    } else {
      this.pending = { at: next, hits: 1 };
    }
    this.lastConf = bv;
    return { next: this.displayed, conf: bv, jumped, best, searching: this.searching };
  }
}

class Listener {
  constructor({ onOnset, onFrame }) {
    this.onOnset = onOnset;
    this.onFrame = onFrame || (() => {});
    this.sensitivity = 0.55;
    this.running = false;
  }

  async startMic() {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    await this._setup();
    this.stream = stream;
    this._connect(this.ctx.createMediaStreamSource(stream));
  }

  async startElement(audioEl) {
    await this._setup();
    this.audioEl = audioEl;
    const src = this.ctx.createMediaElementSource(audioEl);
    src.connect(this.ctx.destination);
    this._connect(src);
    await audioEl.play();
  }

  async _setup() {
    this.stop();
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state === 'suspended') await this.ctx.resume();
  }

  _connect(src) {
    const ctx = this.ctx, sr = ctx.sampleRate;
    this.src = src;
    this.small = ctx.createAnalyser(); this.small.fftSize = 2048; this.small.smoothingTimeConstant = 0;
    this.big = ctx.createAnalyser(); this.big.fftSize = 8192; this.big.smoothingTimeConstant = 0;
    src.connect(this.small); src.connect(this.big);

    this.sFreq = new Float32Array(this.small.frequencyBinCount);
    this.sPrev = new Float32Array(this.small.frequencyBinCount).fill(-100);
    this.tBuf = new Float32Array(this.small.fftSize);
    this.bFreq = new Float32Array(this.big.frequencyBinCount);
    this.fluxBins = Math.min(this.sFreq.length, Math.round(6000 / (sr / this.small.fftSize)));

    const binHz = sr / this.big.fftSize;
    this.ranges = [];
    for (let m = MIDI_LO; m <= MIDI_HI; m++) {
      const f = 440 * Math.pow(2, (m - 69) / 12);
      let lo = Math.floor(f * Math.pow(2, -0.45 / 12) / binHz);
      let hi = Math.ceil(f * Math.pow(2, 0.45 / 12) / binHz);
      lo = Math.max(1, lo); hi = Math.max(lo, Math.min(hi, this.bFreq.length - 1));
      this.ranges.push([lo, hi]);
    }

    this.ring = [];           // recent salience frames
    this.fluxHist = [];
    this.prevFlux = 0;
    this.lastOnset = -1e9;
    this.pendingCaptures = [];
    this.noiseFloor = null;
    this.lastActive = performance.now();
    this.tickCount = 0;
    this.running = true;
    this.timer = setInterval(() => this._tick(), 20);
  }

  stop() {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.stream) this.stream.getTracks().forEach(t => t.stop());
    this.stream = null;
    if (this.audioEl) { try { this.audioEl.pause(); } catch (e) {} }
    this.audioEl = null;
    if (this.ctx) { try { this.ctx.close(); } catch (e) {} }
    this.ctx = null;
  }

  _salience() {
    this.big.getFloatFrequencyData(this.bFreq);
    const sal = new Float64Array(NNOTES);
    for (let i = 0; i < NNOTES; i++) {
      const [lo, hi] = this.ranges[i];
      let mx = -200;
      for (let b = lo; b <= hi; b++) if (this.bFreq[b] > mx) mx = this.bFreq[b];
      sal[i] = mx > -160 ? Math.pow(10, mx / 40) : 0; // sqrt of linear amplitude
    }
    return sal;
  }

  _tick() {
    if (!this.running) return;
    const now = performance.now();
    this.tickCount++;

    // loudness
    this.small.getFloatTimeDomainData(this.tBuf);
    let e = 0; for (let i = 0; i < this.tBuf.length; i++) e += this.tBuf[i] * this.tBuf[i];
    const rms = Math.sqrt(e / this.tBuf.length);
    if (this.noiseFloor === null) this.noiseFloor = Math.max(rms, 1e-4);
    this.noiseFloor = rms < this.noiseFloor ? rms : this.noiseFloor * 1.0015; // slow rise, fast fall
    this.noiseFloor = Math.max(this.noiseFloor, 2e-5);
    const active = rms > Math.max(this.noiseFloor * 2.5, 0.0015);
    if (active) this.lastActive = now;

    // spectral flux (dB rise summed over bins)
    this.small.getFloatFrequencyData(this.sFreq);
    let flux = 0;
    for (let i = 2; i < this.fluxBins; i++) {
      const v = Math.max(-100, this.sFreq[i]);
      const d = v - this.sPrev[i];
      if (d > 0) flux += d;
      this.sPrev[i] = v;
    }
    flux /= this.fluxBins;

    const sal = this._salience();
    this.ring.push(sal); if (this.ring.length > 12) this.ring.shift();

    // adaptive threshold
    const h = this.fluxHist;
    h.push(flux); if (h.length > 40) h.shift();
    const sorted = h.slice().sort((x, y) => x - y);
    const med = sorted[Math.floor(sorted.length / 2)] || 0;
    const s = this.sensitivity; // 0..1
    const thr = med * (1.9 - 0.8 * s) + (2.6 - 2.2 * s);

    let onset = false;
    if (flux > thr && this.prevFlux <= thr && now - this.lastOnset > 75 && active) {
      onset = true;
      this.lastOnset = now;
      const pre = this.ring.length > 5 ? this.ring[this.ring.length - 5] : this.ring[0];
      this.pendingCaptures.push({ due: this.tickCount + 4, pre });
    }
    this.prevFlux = flux;

    // capture the observation a few frames after the onset, once the big window has the new notes
    while (this.pendingCaptures.length && this.pendingCaptures[0].due <= this.tickCount) {
      const { pre } = this.pendingCaptures.shift();
      const diff = new Float64Array(NNOTES);
      for (let i = 0; i < NNOTES; i++) diff[i] = Math.max(0, sal[i] - 0.9 * pre[i]);
      const cNew = normalize(foldChroma(diff));
      const cNow = normalize(foldChroma(sal));
      const chroma = new Float64Array(12);
      for (let i = 0; i < 12; i++) chroma[i] = 0.7 * cNew[i] + 0.3 * cNow[i];
      normalize(chroma);
      const nNew = normalize(Float64Array.from(diff)), nNow = normalize(Float64Array.from(sal));
      const notes = new Float64Array(NNOTES);
      for (let i = 0; i < NNOTES; i++) notes[i] = 0.7 * nNew[i] + 0.3 * nNow[i];
      normalize(notes);
      this.onOnset({ chroma, notes }, now);
    }

    this.onFrame({ rms, active, flux, thr, onset, silentFor: now - this.lastActive, sinceOnset: now - this.lastOnset });
  }
}

window.PianoFollow = { Follower, Listener, chromaTemplate };
})();
