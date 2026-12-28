'use strict';
const { Follower, Listener } = window.PianoFollow;
const Lyrics = window.PianoFollowLyrics;
const Store = window.PianoFollowStore;
const $ = (s) => document.querySelector(s);

const PAUSE_SILENCE_MS = 900;   // quiet this long: paused
const PAUSE_NO_ONSET_MS = 3000; // or no new notes this long (e.g. holding a chord)

const app = {
  osmd: null,
  events: [],
  boxes: [],
  follower: null,
  listener: null,
  mode: null,            // 'mic' | 'recording' | null
  paused: true,
  lastObs: null,
  zoom: 1.0,
  scoreName: '',
};

// ---------------------------------------------------------------- UI helpers
let toastTimer = null;
function toast(msg, ms = 4500) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  if (ms) toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}
function setStatus(text, cls) {
  const s = $('#status');
  s.textContent = text;
  s.className = 'status ' + (cls || '');
}
function setColor(c) { document.documentElement.style.setProperty('--hl', c); }

// ---------------------------------------------------------------- score loading
function bufferToOsmdInput(buf) {
  const u8 = new Uint8Array(buf);
  if (u8[0] === 0x50 && u8[1] === 0x4b) { // .mxl is a zip; OSMD unpacks a binary string starting with "PK"
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return s;
  }
  if (u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder('utf-16le').decode(u8);
  if (u8[0] === 0xfe && u8[1] === 0xff) return new TextDecoder('utf-16be').decode(u8);
  return new TextDecoder('utf-8').decode(u8);
}

async function loadScore(buf, name) {
  stopListening();
  setStatus('Rendering…', 'busy');
  const container = $('#score');
  container.innerHTML = '';
  document.body.classList.add('loaded');
  app.osmd = new opensheetmusicdisplay.OpenSheetMusicDisplay(container, {
    backend: 'svg',
    autoResize: false,
    drawTitle: true,
    drawingParameters: 'default',
    followCursor: false,
    pageFormat: 'Endless',
    cursorsOptions: [{ type: 0, color: '#000000', alpha: 0, follow: false }],
  });
  try {
    await app.osmd.load(bufferToOsmdInput(buf));
  } catch (e) {
    document.body.classList.remove('loaded');
    setStatus('Could not read score', '');
    toast('Could not read that score: ' + (e && e.message ? e.message : e), 8000);
    return;
  }
  app.scoreName = name;
  app.events = [];
  app.follower = null;
  lastScrollY = null;
  document.title = name.replace(/\.(mxl|musicxml|xml)$/i, '') + ' · Piano Follow';
  render();
  app.events = buildEvents(app.osmd);
  if (!app.events.length) { toast('This score has no notes I can follow.'); return; }
  app.follower = new Follower(app.events);
  app.scoreMeta = { title: app.osmd.Sheet.TitleString || '', composer: app.osmd.Sheet.ComposerString || '' };
  $('#listenBtn').disabled = false;
  $('#restartBtn').disabled = false;
  $('#score').classList.add('clickable');
  drawHighlight(true);
  const nm = app.osmd.GraphicSheet.MeasureList.length;
  setStatus(`${nm} measures · press Listen`, 'idle');
  Lyrics.onScoreLoaded();
  window.__pf = app; // handy for debugging in the console
}

function render() {
  const o = app.osmd;
  o.zoom = app.zoom;
  o.render();
  let ov = $('#overlay');
  if (!ov) {
    ov = document.createElement('div');
    ov.id = 'overlay';
    ov.innerHTML = '<div class="mbox after"></div><div class="mbox next"></div><div class="nline"></div>';
  }
  $('#score').appendChild(ov);
  app.boxes = measureBoxes(o);
  if (app.events.length) refreshEventPositions();
}

/** Walk the OSMD cursor once and collect every chord onset (tied continuations dropped). */
function buildEvents(osmd) {
  const c = osmd.cursor;
  c.show(); c.reset();
  const events = [];
  const sm = osmd.Sheet.SourceMeasures;
  const visits = {};
  let guard = 0, cum = 0, cumSec = 0, prevM = -1, prevT = -1;
  const bpmOf = (m) => (sm[m] && sm[m].tempoInBPM > 0 ? sm[m].tempoInBPM : (osmd.Sheet.DefaultStartTempoInBpm || 100));
  while (!c.Iterator.EndReached && guard++ < 200000) {
    const it = c.Iterator;
    const pitches = [], lyr = [];
    const mi = it.CurrentMeasureIndex;
    const t = it.currentTimeStamp ? it.currentTimeStamp.RealValue : 0;
    // performance time in whole notes (repeats expanded): add a measure's length each time we leave it
    if (mi !== prevM || t < prevT) {
      if (prevM >= 0 && sm[prevM]) {
        cum += sm[prevM].Duration.RealValue;
        cumSec += sm[prevM].Duration.RealValue * 240 / bpmOf(prevM); // whole notes -> seconds at the written tempo
      }
      visits[mi] = (visits[mi] || 0) + 1;
      prevM = mi;
    }
    prevT = t;
    const mStart = sm[mi] ? sm[mi].AbsoluteTimestamp.RealValue : t;
    for (const ve of it.CurrentVoiceEntries || []) {
      const le = ve.LyricsEntries;
      const entries = le && typeof le.values === 'function' ? le.values() : [];
      if (entries.length) {
        // verse 1 on the first pass through these bars, verse 2 on the second, ...
        const byVerse = {};
        for (const en of entries) byVerse[parseInt(en.VerseNumber, 10) || 1] = en;
        const verses = Object.keys(byVerse).map(Number).sort((a, b) => a - b);
        const en = byVerse[visits[mi]] || (visits[mi] > 1 && verses.length > 1 ? null : byVerse[verses[0]]);
        if (en && en.Text && en.Text.trim()) {
          const syl = en.Word && en.Word.Syllables ? en.Word.Syllables : [en];
          lyr.push({ text: en.Text.trim(), joinNext: syl.length > 1 && syl.indexOf(en) < syl.length - 1 });
        }
      }
      for (const n of ve.Notes || []) {
        if (!n.Pitch || (n.isRest && n.isRest())) continue;
        if (n.NoteTie && n.NoteTie.StartNote && n.NoteTie.StartNote !== n) continue;
        const ht = typeof n.halfTone === 'number' ? n.halfTone : n.Pitch.getHalfTone();
        pitches.push(ht + 12); // OSMD halfTone + 12 = MIDI
      }
    }
    if (pitches.length) {
      events.push({
        measure: mi,
        t,
        pw: cum + (t - mStart),
        sec: cumSec + (t - mStart) * 240 / bpmOf(mi),
        lyrics: lyr,
        pitches: [...new Set(pitches)].sort((a, b) => a - b),
        cursorIndex: guard - 1,
      });
    }
    c.next();
  }
  app.cursorSteps = guard;
  refreshEventPositions(events);
  c.hide();
  return events;
}

/** Record where the OSMD cursor sits for each event (pixel coords inside #score). */
function refreshEventPositions(events = app.events) {
  const c = app.osmd.cursor;
  c.show(); c.reset();
  let step = 0, k = 0;
  while (k < events.length && !c.Iterator.EndReached) {
    if (step === events[k].cursorIndex) {
      const el = c.cursorElement;
      events[k].x = parseFloat(el.style.left) + (el.width || 3) / 2;
      events[k].y = parseFloat(el.style.top);
      events[k].h = el.height || parseFloat(el.style.height) || 40;
      k++;
    }
    c.next(); step++;
  }
  c.hide();
}

/** Pixel boxes (inside #score) for each measure, spanning all staves of its system. */
function measureBoxes(osmd) {
  const svg = $('#score svg');
  const ox = svg ? svg.getBoundingClientRect().left - $('#score').getBoundingClientRect().left : 0;
  const oy = svg ? svg.getBoundingClientRect().top - $('#score').getBoundingClientRect().top : 0;
  const k = 10 * osmd.zoom;
  return osmd.GraphicSheet.MeasureList.map((staves) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const gm of staves || []) {
      if (!gm || !gm.PositionAndShape) continue;
      const ps = gm.PositionAndShape;
      const ax = ps.AbsolutePosition.x, ay = ps.AbsolutePosition.y;
      x0 = Math.min(x0, ax); x1 = Math.max(x1, ax + ps.Size.width);
      y0 = Math.min(y0, ay); y1 = Math.max(y1, ay + ps.Size.height);
    }
    if (!isFinite(x0)) return null;
    return {
      x: ox + x0 * k - 2,
      y: oy + (y0 - 2.2) * k,
      w: (x1 - x0) * k + 4,
      h: (y1 - y0 + 4.4) * k,
    };
  });
}

// ---------------------------------------------------------------- highlighting & scrolling
let lastScrollY = null;
function place(el, b) {
  if (!b) { el.style.opacity = 0; return; }
  el.style.opacity = '';
  el.style.left = b.x + 'px'; el.style.top = b.y + 'px';
  el.style.width = b.w + 'px'; el.style.height = b.h + 'px';
}

function drawHighlight(forceScroll) {
  if (!app.follower) return;
  const idx = app.follower.displayed;
  const ev = app.events[idx];
  const b = app.boxes[ev.measure];
  const nextBox = $('.mbox.next'), afterBox = $('.mbox.after'), line = $('.nline');
  const paused = app.paused;
  [nextBox, afterBox, line].forEach(el => el.classList.toggle('paused', paused));
  place(nextBox, b);
  // faint outline on the measure after, so you can see what's coming
  const afterM = app.events.find((e, i) => i > idx && e.measure !== ev.measure);
  place(afterBox, afterM ? app.boxes[afterM.measure] : null);
  if (ev.x != null && b) {
    line.style.opacity = '';
    line.style.left = ev.x + 'px';
    line.style.top = b.y + 'px';
    line.style.height = b.h + 'px';
  }
  if (b) scrollToBox(b, forceScroll);
  Lyrics.update(forceScroll);
}

function scrollToBox(b, force) {
  const sc = $('#scroller');
  const scoreTop = $('#score').offsetTop;
  const yTop = scoreTop + b.y;
  const target = Math.max(0, yTop - sc.clientHeight * 0.22);
  const visibleTop = sc.scrollTop, visibleBot = sc.scrollTop + sc.clientHeight;
  const offscreen = yTop < visibleTop + 10 || yTop + b.h > visibleBot - 40;
  // scroll line by line: when the highlighted system changes, or if it's off-screen
  if (force || offscreen || lastScrollY === null || Math.abs(lastScrollY - b.y) > 4) {
    lastScrollY = b.y;
    sc.scrollTo({ top: target, behavior: 'smooth' });
  }
}

// ---------------------------------------------------------------- listening
function onOnset(obs) {
  if (!app.follower) return;
  if (app.paused) {
    app.paused = false;
    if (app.skipBoost) app.skipBoost = false;   // fresh start or a clicked measure: keep that prior
    else app.follower.resumeBoost();
  }
  app.lastObs = obs;
  const r = app.follower.observe(obs);
  drawHighlight(r.jumped);
  updateStatus();
}

function onFrame(f) {
  if (!app.follower) return;
  const shouldPause = f.silentFor > PAUSE_SILENCE_MS || f.sinceOnset > PAUSE_NO_ONSET_MS;
  if (shouldPause && !app.paused) {
    app.paused = true;
    drawHighlight(false);
    updateStatus();
  }
  if (!$('#meter').hidden && (app._meterTick = (app._meterTick || 0) + 1) % 2 === 0) drawMeter(f);
}

function updateStatus() {
  if (!app.listener || !app.mode) return;
  const ev = app.events[app.follower.displayed];
  const m = ev.measure + 1;
  if (app.follower.searching && !app.paused) setStatus('Finding your place…', 'busy');
  else if (app.paused) setStatus(`Paused at m. ${m}`, 'paused');
  else setStatus(`m. ${m} · ${Math.round(app.follower.lastConf * 100)}% sure`, 'following');
}

function drawMeter(f) {
  const cv = $('#meterCanvas'), g = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  g.clearRect(0, 0, W, H);
  const names = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  const css = getComputedStyle(document.documentElement);
  const hl = css.getPropertyValue('--hl').trim() || '#e5322d';
  const muted = css.getPropertyValue('--muted').trim();
  const bw = W / 12, top = 4, base = H - 16;
  const want = app.follower ? app.follower.tmpl[app.follower.displayed] : null;
  for (let i = 0; i < 12; i++) {
    const x = i * bw;
    if (app.lastObs) {
      const v = app.lastObs.chroma[i];
      g.fillStyle = hl; g.globalAlpha = app.paused ? 0.35 : 0.9;
      g.fillRect(x + 3, base - v * (base - top), bw - 6, v * (base - top));
      g.globalAlpha = 1;
    }
    if (want) {
      const v = want[i];
      g.strokeStyle = muted; g.lineWidth = 1.5;
      g.strokeRect(x + 2.5, base - v * (base - top), bw - 5, v * (base - top));
    }
    g.fillStyle = muted; g.font = '10px -apple-system, sans-serif'; g.textAlign = 'center';
    g.fillText(names[i], x + bw / 2, H - 4);
  }
  // input level dot
  g.fillStyle = f.active ? '#1f8a4c' : muted;
  g.beginPath(); g.arc(W - 5, 6, 3.5, 0, Math.PI * 2); g.fill();
}

function ensureListener() {
  if (!app.listener) app.listener = new Listener({ onOnset, onFrame });
  app.listener.sensitivity = $('#sensInput').value / 100;
  return app.listener;
}

async function startMic() {
  const L = ensureListener();
  try {
    await L.startMic();
  } catch (e) {
    toast('Microphone unavailable: ' + (e.message || e) + '\nAllow microphone access for this page and try again.', 8000);
    return;
  }
  app.mode = 'mic';
  app.paused = true;
  app.skipBoost = true;
  if (!app.manualPos) app.follower.startSearch();  // work out where you are from what you play
  app.manualPos = false;
  $('#listenBtn').textContent = 'Stop';
  $('#listenBtn').classList.add('on');
  setStatus(app.follower.searching ? 'Listening… play from anywhere' : `Listening… start at m. ${app.events[app.follower.displayed].measure + 1}`, 'following');
  drawHighlight(false);
}

async function startRecording(url) {
  if (!app.follower) { toast('Open a score first.'); return; }
  const L = ensureListener();
  const el = new Audio();
  el.src = url;
  el.addEventListener('ended', () => { stopListening(); setStatus('Recording finished', 'idle'); });
  try {
    await L.startElement(el);
  } catch (e) {
    toast('Could not play that recording: ' + (e.message || e), 6000);
    return;
  }
  app.mode = 'recording';
  app.paused = true;
  app.skipBoost = true;
  if (!app.manualPos) app.follower.startSearch();
  app.manualPos = false;
  $('#listenBtn').textContent = 'Stop';
  $('#listenBtn').classList.add('on');
  $('#listenBtn').disabled = false;
  setStatus('Following recording…', 'following');
}

function stopListening() {
  if (app.listener) app.listener.stop();
  app.mode = null;
  app.paused = true;
  $('#listenBtn').textContent = 'Listen';
  $('#listenBtn').classList.remove('on');
  if (app.follower) { drawHighlight(false); setStatus(`Stopped at m. ${app.events[app.follower.displayed].measure + 1}`, 'idle'); }
}

function jumpToMeasure(mi) {
  if (!app.follower) return;
  mi = Math.max(0, Math.min(app.boxes.length - 1, mi));
  let k = app.events.findIndex(e => e.measure >= mi);
  if (k < 0) k = app.events.length - 1;
  app.follower.setPosition(k);
  app.paused = true;
  app.manualPos = true;
  app.skipBoost = true;
  drawHighlight(true);
  if (app.mode) updateStatus(); else setStatus(`Ready at m. ${app.events[k].measure + 1}`, 'idle');
}

// ---------------------------------------------------------------- import
const MAC_PDF_HELP = 'To open a PDF, start Piano Follow on your Mac (double-click start.command in the piano-follow '
  + 'folder), then reload this page and open the PDF again. The website uses the Mac app to read the notes. '
  + 'MusicXML (.mxl) files work without it.';

async function importFile(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (['mp3', 'wav', 'm4a', 'ogg', 'flac', 'aac'].includes(ext)) {
    return startRecording(URL.createObjectURL(file));
  }
  await Store.ready;
  if (['mxl', 'musicxml', 'xml'].includes(ext)) {
    const buf = await file.arrayBuffer();
    await loadScore(buf, file.name);
    // keep a copy (local library, or this browser), best effort
    Store.saveScore(file, buf).then(r => { app.scoreName = r.name; Lyrics.onScoreLoaded(); refreshLibrary(); }).catch(() => {});
    return;
  }
  if (['pdf', 'mscz'].includes(ext)) {
    if (!Store.hasServer) {
      toast(ext === 'pdf' ? MAC_PDF_HELP
        : 'MuseScore files are converted on your Mac. Or in MuseScore: File → Export → MusicXML (.mxl), and open that here.', 20000);
      return;
    }
    setStatus(ext === 'pdf' ? 'Reading PDF (optical music recognition)…' : 'Converting MuseScore file…', 'busy');
    toast(ext === 'pdf' ? 'Converting the PDF to notes. This can take a minute or two for a long piece.' : 'Converting…', 0);
    try {
      const res = await Store.convert(file);
      const { buf } = await Store.open(res.url);
      $('#toast').hidden = true;
      await loadScore(buf, res.name);
      if (res.note) toast(res.note);
      refreshLibrary();
    } catch (e) {
      setStatus('Import failed', '');
      toast(String(e.message || e), 15000);
    }
    return;
  }
  toast('Unsupported file: ' + file.name);
}

async function refreshLibrary() {
  try {
    await Store.ready;
    const items = await Store.list();
    const sel = $('#librarySelect');
    sel.innerHTML = `<option value="">${Store.hasServer ? 'Library…' : 'Saved in this browser…'}</option>`;
    for (const it of items) {
      const o = document.createElement('option');
      o.value = it.ref; o.dataset.kind = it.kind;
      o.textContent = (it.kind === 'audio' ? '▶ ' : '') + it.name;
      sel.appendChild(o);
    }
    sel.hidden = !Store.hasServer && !items.length;
  } catch (e) { /* storage unavailable (private window): opening files still works */ }
}

async function openFromUrl(ref) {
  const { name, buf } = await Store.open(ref);
  await loadScore(buf, name);
}

// ---------------------------------------------------------------- wiring
function init() {
  setColor($('#colorInput').value);
  $('#colorInput').addEventListener('input', e => setColor(e.target.value));
  $('#sensInput').addEventListener('input', e => { if (app.listener) app.listener.sensitivity = e.target.value / 100; });
  $('#meterToggle').addEventListener('change', e => { $('#meter').hidden = !e.target.checked; });
  $('#meter').hidden = !$('#meterToggle').checked;

  $('#fileInput').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) importFile(f); });
  $('#audioInput').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) startRecording(URL.createObjectURL(f)); });
  $('#librarySelect').addEventListener('change', async e => {
    const opt = e.target.selectedOptions[0]; const url = e.target.value; e.target.value = '';
    if (!url) return;
    if (opt.dataset.kind === 'audio') startRecording(url);
    else openFromUrl(url).catch(err => toast('Could not open: ' + err.message));
  });

  $('#listenBtn').addEventListener('click', () => { if (app.mode) stopListening(); else startMic(); });
  $('#restartBtn').addEventListener('click', () => jumpToMeasure(0));
  $('#zoomIn').addEventListener('click', () => setZoom(app.zoom * 1.12));
  $('#zoomOut').addEventListener('click', () => setZoom(app.zoom / 1.12));

  $('#score').addEventListener('click', e => {
    if (!app.boxes.length) return;
    const r = $('#score').getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const mi = app.boxes.findIndex(b => b && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
    if (mi < 0) return;
    if (Lyrics.handleScoreClick(mi, x)) return;
    jumpToMeasure(mi);
  });

  document.addEventListener('keydown', e => {
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName) || !app.follower) return;
    if (Lyrics.handleKey(e)) return;
    const curM = app.events[app.follower.displayed].measure;
    if (e.key === ' ') { e.preventDefault(); app.mode ? stopListening() : startMic(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); jumpToMeasure(curM + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); jumpToMeasure(curM - 1); }
    else if (e.key === 'Home') { e.preventDefault(); jumpToMeasure(0); }
    else if (e.key === '+' || e.key === '=') setZoom(app.zoom * 1.12);
    else if (e.key === '-') setZoom(app.zoom / 1.12);
  });

  // drag and drop anywhere
  window.addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('dragging'); });
  window.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('dragging'); });
  window.addEventListener('drop', e => {
    e.preventDefault(); document.body.classList.remove('dragging');
    const f = e.dataTransfer.files[0]; if (f) importFile(f);
  });

  let rt = null;
  window.addEventListener('resize', () => {
    clearTimeout(rt);
    rt = setTimeout(relayout, 250);
  });

  const showHint = () => {
    const has = Store.hasServer;
    $('#serverHint').textContent = has
      ? (Store.audiveris ? (Store.remote ? 'Connected to Piano Follow on your Mac: PDF import is ready.' : 'PDF import is ready.')
        : 'PDF import needs Audiveris installed (see README). MusicXML and .mscz work now.')
      : 'Scores you open are kept in this browser, not uploaded. For PDFs, start Piano Follow on your Mac and reload.';
  };
  Store.ready.then(showHint);
  // the website connected to the Mac app after the page loaded (e.g. once Chrome's permission was allowed)
  window.addEventListener('pf-store-change', () => {
    showHint();
    refreshLibrary();
    toast('Connected to Piano Follow on your Mac: PDFs and your Mac library work here now.');
  });
  refreshLibrary();

  // ?score=/library/x.mxl&audio=/library/x.mp3 (handy for testing)
  const qs = new URLSearchParams(location.search);
  if (qs.get('score')) openFromUrl(qs.get('score')).catch(err => toast('Could not open: ' + err.message));
}

/** Re-render after the score area changes size (window resize, lyrics panel shown/hidden). */
function relayout() {
  if (app.osmd && app.events.length) { render(); drawHighlight(true); }
}

function jumpToEvent(k) {
  if (!app.follower) return;
  app.follower.setPosition(k);
  app.paused = true;
  app.manualPos = true;
  app.skipBoost = true;
  drawHighlight(true);
  if (app.mode) updateStatus(); else setStatus(`Ready at m. ${app.events[app.follower.displayed].measure + 1}`, 'idle');
}

function setZoom(z) {
  if (!app.osmd || !app.events.length) return;
  app.zoom = Math.max(0.5, Math.min(2.5, z));
  render();
  drawHighlight(true);
}

app.toast = toast;
app.relayout = relayout;
app.jumpToEvent = jumpToEvent;
Lyrics.init(app);
try { if (localStorage.getItem('pf.lyrics') === '1') Lyrics.toggle(true); } catch (e) {}
init();
