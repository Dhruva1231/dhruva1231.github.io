/*
 * Piano Follow: lyrics panel.
 *
 * Lyrics are tied to positions in the score's play-through (event indices, repeats already expanded),
 * so they follow the same score follower: they move as you play, stop when you stop, and jump with you.
 *
 * Sources: lyrics printed in the score (exact, word by word), LRCLIB search (time-synced lines), or pasted text.
 * Sync: lines are placed on the score by mapping song time to score time. With no anchors that's a straight
 * stretch of the song over the score. Each anchor ("this line starts here") pins a line, and the lines between
 * anchors are spread by their timestamps.
 */
(function () {
'use strict';
const $ = (s) => document.querySelector(s);

// ------------------------------------------------------------------ parsing
function parseLyrics(text) {
  const out = [];
  let timed = 0, untimed = 0;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^\[(ar|ti|al|au|by|offset|length|re|ve|#):/i.test(line)) continue;
    const tags = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const body = line.replace(/\[[^\]]*\]/g, '').trim();
    if (!body) continue;
    if (tags.length) { for (const m of tags) out.push({ text: body, time: +m[1] * 60 + +m[2] }); timed++; }
    else { out.push({ text: body, time: null }); untimed++; }
  }
  if (timed && !untimed) out.sort((a, b) => a.time - b.time);
  else out.forEach(l => { l.time = null; });
  return out;
}

/** Lyrics printed in the score: one token per syllable, joined into words and phrase lines. */
function lyricsFromEvents(events) {
  const toks = [];
  events.forEach((e, i) => { for (const s of e.lyrics || []) toks.push({ ...s, event: i, pw: e.pw }); });
  if (toks.length < 6) return null;
  const lines = [];
  let cur = null, words = 0, prev = null;
  for (const t of toks) {
    const gap = prev ? t.pw - prev.pw : 0;
    const endPunct = prev && /[.,!?;:]$/.test(prev.text);
    const brk = !cur || (prev && !prev.joinNext && (gap >= 0.75 || words >= 9 || (endPunct && words >= 4)));
    if (brk) { cur = { text: '', words: [], event: t.event }; lines.push(cur); words = 0; }
    cur.words.push({ text: t.text, event: t.event, joinNext: t.joinNext });
    if (!t.joinNext) words++;
    prev = t;
  }
  for (const l of lines) l.text = l.words.map(w => w.text + (w.joinNext ? '' : ' ')).join('').trim();
  return lines;
}

// ------------------------------------------------------------------ panel
const L = {
  app: null,
  doc: null,          // { source, lines:[{text,time}], anchors:{lineIdx:eventIdx} }  (saved per score)
  scoreLines: null,   // lyrics printed in the score, if any
  lineEvents: [],     // computed start event per line
  current: -2,
  syncing: false,
  syncCursor: 0,
  history: [],

  init(app) {
    this.app = app;
    $('#lyricsBtn').addEventListener('click', () => this.toggle());
    $('#lyrFind').addEventListener('click', () => this.showForm('find'));
    $('#lyrPaste').addEventListener('click', () => this.showForm('paste'));
    $('#lyrFromScore').addEventListener('click', () => this.useScoreLyrics());
    $('#lyrSync').addEventListener('click', () => this.setSyncing(!this.syncing));
    $('#lyrSyncDone').addEventListener('click', () => this.setSyncing(false));
    $('#lyrSyncUndo').addEventListener('click', () => this.undoAnchor());
    $('#lyrSyncReset').addEventListener('click', () => { if (this.doc) { this.doc.anchors = {}; this.history = []; this.changed(); } });
    $('#lyrFindForm').addEventListener('submit', (e) => { e.preventDefault(); this.search(); });
    $('#lyrPasteUse').addEventListener('click', () => {
      const lines = parseLyrics($('#lyrPasteText').value);
      if (!lines.length) { this.app.toast('No lyric lines found in that text.'); return; }
      this.setDoc({ source: { kind: 'paste' }, lines, anchors: {} });
      this.showForm(null);
    });
    document.querySelectorAll('[data-close-form]').forEach(b => b.addEventListener('click', () => this.showForm(null)));
    $('#lyrLines').addEventListener('click', (e) => {
      const el = e.target.closest('.lyr-line'); if (!el) return;
      const i = +el.dataset.i;
      if (this.syncing) { this.syncCursor = i; this.render(); return; }
      const ev = this.lineEvents[i];
      if (ev != null) this.app.jumpToEvent(ev);
    });
  },

  toggle(on) {
    const want = on == null ? !document.body.classList.contains('lyrics-on') : on;
    document.body.classList.toggle('lyrics-on', want);
    $('#lyricsBtn').classList.toggle('on', want);
    try { localStorage.setItem('pf.lyrics', want ? '1' : '0'); } catch (e) {}
    this.app.relayout();
    if (want) { if (!this.doc && !this.scoreLines) this.showForm('find'); this.update(true); }
  },

  // ---------------------------------------------------- score lifecycle
  async onScoreLoaded() {
    const app = this.app;
    this.doc = null; this.current = -2; this.history = []; this.setSyncing(false);
    this.instrumental = false;
    const token = this.loadToken = (this.loadToken || 0) + 1;
    this.scoreLines = lyricsFromEvents(app.events);
    $('#lyrFromScore').hidden = !this.scoreLines;
    const meta = app.scoreMeta || {};
    $('#lyrTrack').value = (meta.title || '').replace(/\s*\((hook|piano|arr\.?.*|.*version)\)\s*$/i, '').trim()
      || window.PianoFollowMatch.guessSong(app.scoreName);
    $('#lyrArtist').value = meta.composer || '';
    $('#lyrResults').innerHTML = '';
    let saved = null;
    try { await window.PianoFollowStore.ready; saved = await window.PianoFollowStore.loadLyrics(app.scoreName); } catch (e) {}
    if (token !== this.loadToken) return;
    if (saved && saved.lines && saved.lines.length) this.setDoc(saved, false);
    else if (this.scoreLines) this.useScoreLyrics(false);
    else { this.render(); this.autoFind(token); }
    this.updateSourceLabel();
  },

  /** No lyrics yet: look the song up from the file name and title, and use the best match. */
  async autoFind(token) {
    const app = this.app, meta = app.scoreMeta || {};
    const Match = window.PianoFollowMatch, Store = window.PianoFollowStore;
    const q = Match.guessSong(app.scoreName, meta.title, meta.composer);
    if (!q) return;
    $('#lyrSource').textContent = 'Looking up lyrics…';
    let items;
    try { items = await Store.searchLyrics('', '', q); } catch (e) { this.updateSourceLabel(); return; }
    if (token !== this.loadToken || this.doc) return;
    const pick = Match.pickLyrics(items, q);
    if (pick.best) {
      const it = pick.best, lines = parseLyrics(it.synced || it.plain);
      if (!lines.length) { this.updateSourceLabel(); return; }
      this.setDoc({ source: { kind: 'lrclib', auto: true, id: it.id, track: it.track, artist: it.artist, duration: it.duration }, lines, anchors: {} });
      if (!document.body.classList.contains('lyrics-on')) this.toggle(true);
      app.toast(`Lyrics: ${it.track} · ${it.artist}. Wrong song? Press Find in the lyrics panel.`, 7000);
    } else {
      this.instrumental = pick.instrumental;
      this.updateSourceLabel();
      if (pick.instrumental && document.body.classList.contains('lyrics-on')) this.toggle(false);
    }
  },

  useScoreLyrics(save = true) {
    if (!this.scoreLines) return;
    this.setDoc({ source: { kind: 'score' }, lines: this.scoreLines.map(l => ({ text: l.text, time: null })), anchors: {} }, save);
  },

  setDoc(doc, save = true) {
    doc.anchors = doc.anchors || {};
    this.doc = doc; this.current = -2;
    this.showForm(null);
    this.compute();
    this.render();
    this.update(true);
    this.updateSourceLabel();
    if (save) this.save();
  },

  updateSourceLabel() {
    const d = this.doc, el = $('#lyrSource');
    if (!d) { el.textContent = this.instrumental ? 'Instrumental: no lyrics' : 'No lyrics yet'; return; }
    const n = Object.keys(d.anchors).length;
    const src = d.source.kind === 'score' ? 'From the score'
      : d.source.kind === 'lrclib' ? `${d.source.track || ''} · ${d.source.artist || ''}`
      : 'Pasted lyrics';
    el.textContent = src + (d.source.kind === 'score' ? '' : n ? ` · ${n} line${n > 1 ? 's' : ''} synced` : ' · rough sync');
    $('#lyrSync').hidden = d.source.kind === 'score';
  },

  save() {
    const app = this.app;
    if (!app.scoreName || !this.doc) return;
    const doc = this.doc.source.kind === 'score' ? null : this.doc;
    Promise.resolve(window.PianoFollowStore.saveLyrics(app.scoreName, doc)).catch(() => {});
  },

  changed() { this.compute(); this.current = -2; this.render(); this.update(true); this.updateSourceLabel(); this.save(); },

  // ---------------------------------------------------- mapping lines -> score events
  compute() {
    const app = this.app, ev = app.events, d = this.doc;
    this.lineEvents = [];
    if (!d || !ev.length) return;
    if (d.source.kind === 'score' && this.scoreLines) { this.lineEvents = this.scoreLines.map(l => l.event); return; }

    const lines = d.lines;
    // song time per line: real timestamps, or a word-count clock for plain lyrics
    let T, songLen;
    if (lines.every(l => l.time != null)) {
      T = lines.map(l => l.time);
      songLen = Math.max(d.source.duration || 0, T[T.length - 1] + 4);
    } else {
      T = []; let acc = 0;
      for (const l of lines) { T.push(acc); acc += Math.max(2, l.text.split(/\s+/).length); }
      songLen = acc;
    }
    // Map song time -> score time (seconds at the score's written tempo).
    const sEnd = ev[ev.length - 1].sec + 1;
    const ratio = sEnd / songLen;
    const timed = lines.every(l => l.time != null);
    // No pins: if the arrangement is about as long as the song, stretch it over the score; otherwise assume
    // the arrangement plays at the song's speed from the top (pins will fix the rest).
    const slope0 = !timed || (ratio > 0.75 && ratio < 1.33) ? ratio : 1;
    const anchorSlope = timed ? 1 : ratio;   // around a single pin: same speed as the song
    const pts = Object.entries(d.anchors)
      .map(([li, ei]) => [T[+li], ev[Math.min(ev.length - 1, ei)].sec])
      .filter(p => p[0] != null)
      .sort((a, b) => a[0] - b[0]);
    const clampSlope = (x) => (x >= 0.5 && x <= 2 ? x : anchorSlope);
    const f = (t) => {
      if (!pts.length) return t * slope0;
      if (pts.length === 1) return pts[0][1] + (t - pts[0][0]) * anchorSlope;
      let k = 0;
      while (k < pts.length - 2 && t > pts[k + 1][0]) k++;
      const [t0, p0] = pts[k], [t1, p1] = pts[k + 1];
      const seg = t1 > t0 ? (p1 - p0) / (t1 - t0) : anchorSlope;
      if (t < t0 || t > t1) return t < t0 ? p0 + (t - t0) * clampSlope(seg) : p1 + (t - t1) * clampSlope(seg);
      return p0 + (t - t0) * (seg > 0 ? seg : anchorSlope);
    };
    const firstAtLeast = (x) => {
      let lo = 0, hi = ev.length - 1;
      if (x <= ev[0].sec) return 0;
      if (x > ev[hi].sec) return hi;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (ev[mid].sec < x - 1e-6) lo = mid + 1; else hi = mid; }
      return lo;
    };
    // Lines that land before the start or after the end of the arrangement are "outside": shown, never highlighted.
    this.lineEvents = lines.map((l, i) => {
      if (d.anchors[i] != null) return Math.min(ev.length - 1, d.anchors[i]);
      const x = f(T[i]);
      if (x < ev[0].sec - 1.5 || x > sEnd + 1.5) return null;
      return firstAtLeast(x);
    });
  },

  // ---------------------------------------------------- display
  render() {
    const box = $('#lyrLines');
    box.innerHTML = '';
    const d = this.doc;
    if (!d) {
      box.innerHTML = '<div class="lyr-empty">Find the song\'s lyrics online, paste them, or use lyrics printed in the score.</div>';
      return;
    }
    const intro = document.createElement('div');
    intro.className = 'lyr-line lyr-intro'; intro.textContent = '♪';
    intro.dataset.i = -1;
    box.appendChild(intro);
    const scoreWords = d.source.kind === 'score' && this.scoreLines;
    d.lines.forEach((l, i) => {
      const el = document.createElement('div');
      el.className = 'lyr-line';
      el.dataset.i = i;
      if (scoreWords) {
        for (const w of this.scoreLines[i].words) {
          const s = document.createElement('span');
          s.className = 'lyr-w'; s.dataset.ev = w.event;
          s.textContent = w.text + (w.joinNext ? '' : ' ');
          el.appendChild(s);
        }
      } else el.textContent = l.text;
      if (this.lineEvents[i] == null) { el.classList.add('outside'); el.title = 'Not in this arrangement (by the current sync)'; }
      if (this.syncing && d.anchors[i] != null) el.classList.add('anchored');
      if (this.syncing && i === this.syncCursor) el.classList.add('to-set');
      box.appendChild(el);
    });
  },

  /** Called whenever the score follower moves, pauses or jumps. */
  update(force) {
    const app = this.app;
    if (!this.doc || !app.follower || !document.body.classList.contains('lyrics-on')) return;
    const pos = app.follower.displayed;
    let idx = -1;
    for (let i = 0; i < this.lineEvents.length; i++) if (this.lineEvents[i] != null && this.lineEvents[i] <= pos) idx = i;
    const box = $('#lyrLines');
    box.classList.toggle('paused', !!app.paused);
    if (idx !== this.current || force) {
      this.current = idx;
      box.querySelectorAll('.lyr-line').forEach(el => {
        const i = +el.dataset.i;
        el.classList.toggle('past', i < idx);
        el.classList.toggle('now', i === idx);
      });
      const el = box.querySelector(`.lyr-line[data-i="${idx}"]`);
      if (el) {
        const sc = $('#lyrScroll');
        const top = el.offsetTop - sc.clientHeight * 0.3;
        sc.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
      }
    }
    // word-by-word fill for lyrics printed in the score
    const line = box.querySelector('.lyr-line.now');
    if (line) line.querySelectorAll('.lyr-w').forEach(w => w.classList.toggle('sung', +w.dataset.ev < pos));
  },

  // ---------------------------------------------------- sources
  showForm(which) {
    $('#lyrFindForm').hidden = which !== 'find';
    $('#lyrPasteForm').hidden = which !== 'paste';
    if (which === 'find') setTimeout(() => $('#lyrTrack').focus(), 0);
    if (which === 'paste') setTimeout(() => $('#lyrPasteText').focus(), 0);
  },

  async search() {
    const track = $('#lyrTrack').value.trim(), artist = $('#lyrArtist').value.trim();
    const res = $('#lyrResults');
    if (!track) { res.textContent = 'Enter the song title.'; return; }
    res.textContent = 'Searching…';
    let items;
    try {
      await window.PianoFollowStore.ready;
      items = await window.PianoFollowStore.searchLyrics(track, artist);
    } catch (e) { res.textContent = String(e.message || e); return; }
    items = items.filter(it => !it.instrumental && (it.synced || it.plain));
    if (!items.length) { res.textContent = 'No lyrics found. Try a different spelling, leave the artist blank, or paste them.'; return; }
    items.sort((a, b) => (b.synced ? 1 : 0) - (a.synced ? 1 : 0));
    res.innerHTML = '';
    for (const it of items.slice(0, 8)) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'lyr-result';
      const dur = it.duration ? ` · ${Math.floor(it.duration / 60)}:${String(Math.round(it.duration % 60)).padStart(2, '0')}` : '';
      b.innerHTML = `<b></b><span></span>`;
      b.querySelector('b').textContent = it.track;
      b.querySelector('span').textContent = `${it.artist}${it.album ? ' · ' + it.album : ''}${dur} · ${it.synced ? 'time-synced' : 'plain text'}`;
      b.addEventListener('click', () => {
        const lines = parseLyrics(it.synced || it.plain);
        if (!lines.length) { this.app.toast('That result has no lyric lines.'); return; }
        this.setDoc({ source: { kind: 'lrclib', id: it.id, track: it.track, artist: it.artist, duration: it.duration }, lines, anchors: {} });
        this.app.toast(lines[0].time != null
          ? 'Lyrics loaded with a rough sync. Use Sync to pin a couple of lines to the right spots in the score.'
          : 'Plain lyrics loaded. Use Sync to place lines on the score as you play.', 7000);
      });
      res.appendChild(b);
    }
  },

  // ---------------------------------------------------- sync
  setSyncing(on) {
    this.syncing = !!on && !!this.doc && this.doc.source.kind !== 'score';
    $('#lyrSyncBar').hidden = !this.syncing;
    $('#lyrSync').classList.toggle('on', this.syncing);
    document.body.classList.toggle('lyr-syncing', this.syncing);
    if (this.syncing) {
      const set = Object.keys(this.doc.anchors).map(Number);
      this.syncCursor = set.length ? Math.min(this.doc.lines.length - 1, Math.max(...set) + 1) : 0;
    }
    this.render(); this.current = -2; this.update(true);
  },

  setAnchor(lineIdx, eventIdx) {
    if (!this.doc || lineIdx < 0 || lineIdx >= this.doc.lines.length) return;
    this.history.push([lineIdx, this.doc.anchors[lineIdx]]);
    this.doc.anchors[lineIdx] = eventIdx;
    // drop anchors that now contradict the order (an earlier line placed after a later one)
    for (const k of Object.keys(this.doc.anchors).map(Number)) {
      if ((k < lineIdx && this.doc.anchors[k] > eventIdx) || (k > lineIdx && this.doc.anchors[k] < eventIdx)) delete this.doc.anchors[k];
    }
    this.syncCursor = Math.min(this.doc.lines.length - 1, lineIdx + 1);
    this.changed();
  },

  undoAnchor() {
    const h = this.history.pop(); if (!h) return;
    if (h[1] == null) delete this.doc.anchors[h[0]]; else this.doc.anchors[h[0]] = h[1];
    this.syncCursor = h[0];
    this.changed();
  },

  /** Enter while syncing: the selected line starts where you are right now. */
  handleKey(e) {
    if (!this.syncing || e.key !== 'Enter') return false;
    e.preventDefault();
    const app = this.app;
    const pos = app.paused ? app.follower.displayed : Math.max(0, app.follower.displayed - 1);
    this.setAnchor(this.syncCursor, pos);
    return true;
  },

  /** Click on the score while syncing: the selected line starts at the clicked note. */
  handleScoreClick(measureIdx, x) {
    if (!this.syncing) return false;
    const ev = this.app.events;
    const cands = [];
    ev.forEach((e, i) => { if (e.measure === measureIdx) cands.push(i); });
    if (!cands.length) return true;
    // the same bars can be played more than once (repeats): take the pass after the previous pinned line
    let minEv = -1;
    for (const [k, v] of Object.entries(this.doc.anchors)) if (+k < this.syncCursor) minEv = Math.max(minEv, v);
    const passes = [];
    for (const i of cands) { if (!passes.length || i !== passes[passes.length - 1][passes[passes.length - 1].length - 1] + 1) passes.push([i]); else passes[passes.length - 1].push(i); }
    const pass = passes.find(p => p[p.length - 1] >= minEv) || passes[passes.length - 1];
    let best = pass[0], bd = Infinity;
    for (const i of pass) { const dd = Math.abs((ev[i].x ?? 0) - x); if (dd < bd) { bd = dd; best = i; } }
    this.setAnchor(this.syncCursor, best);
    return true;
  },
};

window.PianoFollowLyrics = L;
})();
