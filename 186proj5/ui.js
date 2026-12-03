{
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TC = ['#dfe9f3', '#8fd3ff', '#ff5c8a', '#6fe3b1', '#ffb38a', '#ffd166', '#c9b3ff'];
const tcol = t => TC[t] || TC[0];
const SHORT = { MASTER: 'MASTER', BEGIN_CKPT: 'BEGIN CK', END_CKPT: 'END CK', UPDATE_PAGE: 'UPDATE', UNDO_UPDATE_PAGE: 'CLR', COMMIT: 'COMMIT', ABORT: 'ABORT', END: 'END' };

// ---------- code rendering ----------
function isProv(fn, n) { return (FN[fn] && FN[fn].provided || []).some(([a, b]) => n >= a && n <= b); }
function codeHTML(fn, from, to, hot, sel) {
  const c = CODE[fn]; if (!c) return '';
  let h = '';
  for (let n = Math.max(from, c.start); n <= Math.min(to, c.start + c.lines.length - 1); n++) {
    const cls = ['ln'];
    if (hot && n >= hot[0] && n <= hot[1]) cls.push('hot');
    if (sel && n >= sel[0] && n <= sel[1]) cls.push('sel');
    if (isProv(fn, n)) cls.push('prov');
    h += `<div class="${cls.join(' ')}" data-n="${n}"><i>${n}</i>${esc(c.lines[n - c.start]) || ' '}</div>`;
  }
  return h;
}

// ---------- simulator ----------
const bugs = {};
let cur = 'ex1', ops = [], crashOn = true, init = true, run = null, idx = 0;
const PHASES = [['forward', 'Before the crash'], ['crash', 'Crash'], ['analysis', 'Analysis'], ['redo', 'Redo'], ['undo', 'Undo']];
function load(k, keepIdx) {
  cur = k; const P = PRESETS[k];
  ops = P.ops.map(o => Object.assign({}, o)); crashOn = P.crash; init = P.init !== false;
  recompute(keepIdx ? idx : (P.crash ? firstOf('crash', true) : 0));
  document.querySelectorAll('#presets button').forEach(b => b.setAttribute('aria-pressed', b.dataset.k === k));
}
function firstOf(ph, pending) { if (pending) return -1; const i = run.steps.findIndex(s => s.phase === ph); return i; }
function recompute(target) {
  run = ENGINE.run(ops, { crash: crashOn, step: PRESETS[cur].step, init, bugs });
  $('scrub').max = run.steps.length - 1;
  if (target === -1) { const i = run.steps.findIndex(s => s.phase === 'crash'); target = i > 0 ? i - 1 : 0; }
  go(target == null ? idx : target);
}
function go(i) {
  idx = Math.max(0, Math.min(run.steps.length - 1, i));
  render();
}
function render() {
  const st = run.steps[idx], prev = run.steps[idx - 1], S = st.S;
  $('scrub').value = idx;
  $('count').textContent = `step ${idx + 1} / ${run.steps.length}`;
  $('prev').disabled = idx === 0; $('next').disabled = idx === run.steps.length - 1;
  // phases
  $('phases').innerHTML = PHASES.map(([k, l]) => {
    const i = run.steps.findIndex(s => s.phase === k);
    return `<button data-ph="${i}" ${i < 0 ? 'disabled' : ''} aria-pressed="${st.phase === k}">${l}</button>`;
  }).join('');
  // narration
  const fnLink = CODE[st.fn] ? `<a class="chip" href="#functions" data-fn="${st.fn}">${esc(st.fn)}${st.lines ? ' · lines ' + st.lines[0] + '–' + st.lines[1] : ''}</a>` : `<span class="chip">${esc(st.fn)}</span>`;
  $('narr').className = 'panel narr' + (st.warn ? ' warn' : '');
  $('narr').innerHTML = fnLink + '<div style="margin-top:8px">' + esc(st.msg) + '</div>' +
    (st.checks ? '<div class="checks">' + st.checks.map(([q, ok]) => `<span class="${ok ? 'y' : 'n'}">${ok ? '✓' : '✗'} ${esc(q)}</span>`).join('') + '</div>' : '');
  $('verify').innerHTML = st.verify ? '<div class="panel"><b>Check against what users were told</b><table><thead><tr><th>Page</th><th>Should be</th><th>Is</th><th></th></tr></thead><tbody>' +
    st.verify.map(v => `<tr><td>P${v.p}</td><td class="mono">${esc(v.want)}</td><td class="mono">${esc(v.got)}</td><td class="${v.ok ? 'y' : 'n'}">${v.ok ? '✓ correct' : '✗ wrong'}</td></tr>`).join('') +
    '</tbody></table><p class="small" style="margin:8px 0 0">"Should be": only writes of transactions whose commit returned, minus anything they rolled back to a savepoint.</p></div>' : '';
  $('simcode').innerHTML = st.lines && CODE[st.fn] ? codeHTML(st.fn, st.lines[0] - 3, st.lines[1] + 3, st.lines) : '';
  $('simcode').style.display = st.lines && CODE[st.fn] ? '' : 'none';
  $('simgrid').classList.toggle('nocode', !(st.lines && CODE[st.fn]));
  renderTables(S, prev && prev.S);
  drawTape();
}
function rowChg(a, b) { return JSON.stringify(a) !== JSON.stringify(b) ? ' class="chg"' : ''; }
function renderTables(S, P) {
  P = P || S;
  const tt = Object.keys(S.tt);
  let h = '<div class="panel"><h4>Transaction table</h4><table><thead><tr><th>Txn</th><th>Status</th><th class="n">lastLSN</th></tr></thead><tbody>' +
    (tt.length ? tt.map(k => `<tr${rowChg(S.tt[k], P.tt[k])}><td><span class="dot" style="background:${tcol(k)}"></span>T${k}</td><td style="font-size:13px">${S.tt[k].status}${Object.keys(S.tt[k].sps).length ? '<br><span class="small">savepoints ' + Object.entries(S.tt[k].sps).map(([n, l]) => esc(n) + '→' + l).join(', ') + '</span>' : ''}</td><td class="n">${S.tt[k].lastLSN}</td></tr>`).join('') : '<tr><td colspan="3" class="small">empty</td></tr>') + '</tbody></table></div>';
  const d = Object.keys(S.dpt);
  h += '<div class="panel"><h4>Dirty page table</h4><table><thead><tr><th>Page</th><th class="n">recLSN</th></tr></thead><tbody>' +
    (d.length ? d.map(p => `<tr${rowChg(S.dpt[p], P.dpt[p])}><td>P${p}</td><td class="n">${S.dpt[p]}</td></tr>`).join('') : '<tr><td colspan="2" class="small">empty</td></tr>') + '</tbody></table></div>';
  const pages = [...new Set(Object.keys(S.buf).concat(Object.keys(S.disk)))].sort((a, b) => a - b);
  h += '<div class="panel wide"><h4>Pages: memory and disk</h4><div style="overflow-x:auto"><table><thead><tr><th>Page</th><th>Buffer (memory)</th><th class="n">pageLSN</th><th>Disk</th><th class="n">pageLSN</th></tr></thead><tbody>' +
    (pages.length ? pages.map(p => { const b = S.buf[p], k = S.disk[p]; return `<tr${rowChg([b, k], [P.buf[p], P.disk[p]])}><td>P${p}</td><td class="mono">${b ? esc(b.val.join(' | ')) + (b.dirty ? ' <span style="color:var(--pink)">dirty</span>' : '') : '<span class="small">not loaded</span>'}</td><td class="n">${b ? b.plsn : ''}</td><td class="mono">${k ? esc(k.val.join(' | ')) : '0 | 0'}</td><td class="n">${k ? k.plsn : 0}</td></tr>`; }).join('') : '<tr><td colspan="5" class="small">no pages touched yet</td></tr>') + '</tbody></table></div></div>';
  if (S.toUndo) h += '<div class="panel"><h4>toUndo</h4>' + (Object.keys(S.toUndo).length ? Object.keys(S.toUndo).map(k => `<div><span class="dot" style="background:${tcol(k)}"></span>T${k} → <b>${S.toUndo[k]}</b></div>`).join('') : '<span class="small">empty</span>') + '</div>';
  if (S.ended) h += '<div class="panel"><h4>endedTransactions</h4>' + (S.ended.length ? S.ended.map(t => 'T' + t).join(', ') : '<span class="small">empty</span>') + '</div>';
  h += `<div class="panel"><h4>Log state</h4><div>flushedLSN <b>${S.flushed}</b></div><div>master → <b>${S.master}</b></div></div>`;
  $('tables').innerHTML = h;
}
const tapeSvg = $('tapesvg');
function drawTape() {
  if (!run) return;
  const st = run.steps[idx], S = st.S;
  const live = S.log, lost = S.lost || [];
  const items = [];
  live.forEach(r => { if (S.crashAt == null || r.lsn <= S.crashAt) items.push({ r }); });
  lost.forEach(r => items.push({ r, ghost: true }));
  if (S.crashAt != null) items.push({ crash: true });
  live.forEach(r => { if (S.crashAt != null && r.lsn > S.crashAt) items.push({ r }); });
  const box = $('tape').clientWidth || 800;
  const TW = 62, G = 12, M = 14;
  const W = Math.max(box - 2, M * 2 + items.length * (TW + G));
  const H = 220, Y = 84, TH = 58;
  tapeSvg.setAttribute('width', W); tapeSvg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const X = {}; let s = '';
  items.forEach((it, i) => { it.x = M + i * (TW + G); if (it.r && !it.ghost) X[it.r.lsn] = it.x; });
  // arcs
  items.forEach(it => {
    if (!it.r || it.ghost) return;
    const r = it.r;
    if (r.txn != null && r.prev && X[r.prev] != null) {
      const x1 = it.x + TW / 2, x2 = X[r.prev] + TW / 2, h = Math.min(70, 18 + Math.abs(x1 - x2) / 7);
      s += `<path d="M${x1} ${Y} C${x1} ${Y - h},${x2} ${Y - h},${x2} ${Y}" fill="none" stroke="${tcol(r.txn)}" stroke-width="2" opacity=".85" marker-end="url(#ah${r.txn})"/>`;
    }
    if (r.undoNext != null && X[r.undoNext] != null) {
      const x1 = it.x + TW / 2, x2 = X[r.undoNext] + TW / 2, h = Math.min(70, 18 + Math.abs(x1 - x2) / 7);
      s += `<path d="M${x1} ${Y + TH} C${x1} ${Y + TH + h},${x2} ${Y + TH + h},${x2} ${Y + TH}" fill="none" stroke="#ff5c8a" stroke-width="2" stroke-dasharray="5 4" marker-end="url(#ahu)"/>`;
    }
  });
  // tiles
  items.forEach(it => {
    if (it.crash) {
      s += `<g><rect x="${it.x + TW / 2 - 3}" y="${Y - 30}" width="6" height="${TH + 60}" fill="#ff5c8a"/><text x="${it.x + TW / 2}" y="${Y + TH + 46}" text-anchor="middle" fill="#ff5c8a" font-size="14" font-weight="800">crash</text></g>`;
      return;
    }
    const r = it.r, c = r.txn != null ? tcol(r.txn) : '#dfe9f3';
    const hot = !it.ghost && st.hl === r.lsn;
    const curp = !it.ghost && st.cur === r.lsn;
    s += `<g opacity="${it.ghost ? .35 : 1}"><rect x="${it.x}" y="${Y}" width="${TW}" height="${TH}" rx="8" fill="${c}" fill-opacity="${r.type === 'UNDO_UPDATE_PAGE' ? .12 : .22}" stroke="${hot ? '#fff' : c}" stroke-width="${hot ? 3 : 1.4}" ${r.type === 'UNDO_UPDATE_PAGE' ? 'stroke-dasharray="4 3"' : ''}/>`;
    s += `<text x="${it.x + TW / 2}" y="${Y + 20}" text-anchor="middle" fill="#fff" font-size="16" font-weight="800">${r.lsn}</text>`;
    s += `<text x="${it.x + TW / 2}" y="${Y + 36}" text-anchor="middle" fill="${c}" font-size="11" font-weight="600">${SHORT[r.type]}</text>`;
    const sub = r.type === 'MASTER' ? '→ ' + S.master : (r.txn != null ? 'T' + r.txn : '') + (r.page != null ? ' P' + r.page : '');
    s += `<text x="${it.x + TW / 2}" y="${Y + 51}" text-anchor="middle" fill="#b4cce3" font-size="11">${esc(sub)}</text>`;
    if (it.ghost) s += `<line x1="${it.x + 4}" y1="${Y + TH - 4}" x2="${it.x + TW - 4}" y2="${Y + 4}" stroke="#ff5c8a" stroke-width="2"/><text x="${it.x + TW / 2}" y="${Y - 8}" text-anchor="middle" fill="#ff5c8a" font-size="11">lost</text>`;
    s += '</g>';
    if (hot) s += `<path d="M${it.x + TW / 2 - 7} ${Y - 14} l7 9 l7 -9z" fill="#fff"/>`;
    if (curp && !hot) s += `<text x="${it.x + TW / 2}" y="${Y - 8}" text-anchor="middle" fill="#fff" font-size="12" font-weight="800">current</text>`;
    if (!it.ghost && r.lsn === S.flushed) s += `<line x1="${it.x + TW + G / 2}" y1="${Y - 20}" x2="${it.x + TW + G / 2}" y2="${Y + TH + 20}" stroke="#6fe3b1" stroke-width="2" stroke-dasharray="3 3"/><text x="${it.x + TW + G / 2}" y="${H - 8}" text-anchor="middle" fill="#6fe3b1" font-size="11">flushed</text>`;
  });
  const defs = '<defs>' + TC.map((c, i) => `<marker id="ah${i}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${c}"/></marker>`).join('') +
    '<marker id="ahu" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#ff5c8a"/></marker></defs>';
  tapeSvg.innerHTML = defs + `<text x="${M}" y="20" fill="#b4cce3" font-size="12">prevLSN →</text><text x="${M}" y="${H - 8}" fill="#ff5c8a" font-size="12">undoNextLSN ⇢</text>` + s;
  const hx = items.find(it => it.r && !it.ghost && it.r.lsn === st.hl);
  if (hx) { const t = $('tape'); const want = hx.x - t.clientWidth / 2; if (Math.abs(t.scrollLeft - want) > t.clientWidth / 3) t.scrollTo({ left: want, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
}
const tapeRO = new ResizeObserver(() => drawTape()); tapeRO.observe($('tape'));

$('presets').innerHTML = ['ex1', 'ex2', 'ex3', 'blank'].map(k => `<button data-k="${k}">${esc(PRESETS[k].name)}</button>`).join('');
$('presets').addEventListener('click', e => { const b = e.target.closest('button'); if (b) load(b.dataset.k); });
$('phases').addEventListener('click', e => { const b = e.target.closest('button'); if (b && !b.disabled) go(+b.dataset.ph); });
$('prev').onclick = () => go(idx - 1); $('next').onclick = () => go(idx + 1);
$('scrub').oninput = e => go(+e.target.value);
document.addEventListener('keydown', e => {
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && document.activeElement.type !== 'range') return;
  const r = $('sim').getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight) return;
  if (e.key === 'ArrowRight') { go(idx + 1); e.preventDefault(); } if (e.key === 'ArrowLeft') { go(idx - 1); e.preventDefault(); }
});
$('narr').addEventListener('click', e => { const a = e.target.closest('[data-fn]'); if (a) showFn(a.dataset.fn, run.steps[idx].lines); });

// ---------- sandbox ----------
$('opT').innerHTML = [1, 2, 3, 4, 5, 6].map(t => `<option value="${t}">T${t}</option>`).join('');
$('opP').innerHTML = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(p => `<option value="${p}">P${p}</option>`).join('');
const OPB = [['write', 'Write'], ['commit', 'Commit'], ['abort', 'Abort'], ['end', 'End'], ['sp', 'Savepoint s1'], ['rbsp', 'Rollback to s1'], ['ckpt', 'Checkpoint'], ['flushPage', 'Flush page to disk'], ['flushLog', 'Flush log'], ['crash', 'Crash and recover'], ['uncrash', 'Remove the crash']];
$('opbtns').innerHTML = OPB.map(([k, l]) => `<button data-op="${k}">${l}</button>`).join('');
function fwdState() { return run.steps[run.fwdEnd - 1].S; }
function why(k, t, p) {
  const S = fwdState(), e = S.tt[t];
  const endedT = S.log.some(r => r.type === 'END' && r.txn === t) && !e;
  if (crashOn && k !== 'uncrash') return 'This scenario already crashed. Remove the crash to keep adding operations.';
  if (k === 'uncrash') return crashOn ? '' : 'There is no crash to remove.';
  if (k === 'crash' || k === 'ckpt' || k === 'flushLog') return '';
  if (k === 'flushPage') return S.buf[p] && S.buf[p].dirty ? '' : `P${p} isn't dirty in memory.`;
  if (endedT) return `T${t} has already ended. Pick another transaction.`;
  if (k === 'write' || k === 'sp') return !e || e.status === 'RUNNING' ? '' : `T${t} is ${e.status}; it can't do more work.`;
  if (!e) return `T${t} hasn't started. Write something with it first.`;
  if (k === 'commit' || k === 'abort') return e.status === 'RUNNING' ? '' : `T${t} is already ${e.status}.`;
  if (k === 'end') return e.status === 'COMMITTING' || e.status === 'ABORTING' ? '' : `Commit or abort T${t} before ending it.`;
  if (k === 'rbsp') return e.sps.s1 != null && e.status === 'RUNNING' ? '' : `T${t} has no savepoint s1.`;
  return '';
}
$('opbtns').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const k = b.dataset.op, t = +$('opT').value, p = +$('opP').value, o = +$('opO').value;
  const w = why(k, t, p);
  if (w) { $('opmsg').textContent = w; return; }
  if (k === 'uncrash') { crashOn = false; recompute(run.fwdEnd - 1); $('opmsg').textContent = 'Crash removed. Keep adding operations.'; return; }
  if (k === 'crash') { crashOn = true; recompute(-1); go(idx + 1); $('opmsg').textContent = 'Crashed. Step forward through analysis, redo and undo.'; return; }
  const before = run.fwdEnd;
  ops.push(k === 'write' ? { k, t, p, o } : k === 'sp' || k === 'rbsp' ? { k, t, name: 's1' } : k === 'flushPage' ? { k, p } : { k, t });
  recompute(before);
  $('opmsg').textContent = `Added. Step forward to watch it; this operation's steps start here.`;
});

// ---------- bugs ----------
const BUGS = [
  ['put', 'logPageWrite: put instead of putIfAbsent', 'recLSN moves to the latest write, a checkpoint saves the wrong recLSN, and redo starts too late for P1\'s first slot.', 'putDemo'],
  ['noflush', 'commit: no flushToLSN', 'T1 is told it committed, then the crash throws away the unflushed commit record and recovery aborts T1.', 'flushDemo'],
  ['ge', 'rollbackToLSN: ≥ instead of >', 'Rolling back to savepoint s1 also undoes the write at the savepoint\'s own LSN, which came before the savepoint.', 'ex3'],
  ['endFirst', 'end: End record before the rollback', 'The End record links to the Abort, and the CLRs land after the End in the log.', 'ex3'],
  ['noEnded', 'restartAnalysis: no endedTransactions check', 'The stale checkpoint resurrects T5, which committed and ended; recovery aborts it and undoes its committed write.', 'ex2'],
  ['noCkDPT', 'restartAnalysis: ignore the checkpoint\'s DPT', 'P7 and P9 were dirtied before the Begin record, so the scan never adds them; redo skips P7 and T5\'s committed write is lost.', 'ex2'],
  ['noRank', 'restartAnalysis: take the checkpoint status blindly', 'T6 moves backwards from RECOVERY_ABORTING to RUNNING. Here it is caught and re-aborted (an extra Abort record); with a COMMITTING transaction it would abort a committed one.', 'ex2']
];
$('bugs').innerHTML = BUGS.map(([k, t, d, demo]) => `<div class="bug"><input type="checkbox" id="bug-${k}" data-b="${k}"><div><label for="bug-${k}"><b>${esc(t)}</b></label><span class="small">${esc(d)}</span><br><button data-demo="${demo}" data-b="${k}">Load demo with this bug on</button></div></div>`).join('');
$('bugs').addEventListener('change', e => { const k = e.target.dataset.b; if (!k) return; bugs[k] = e.target.checked; recompute(idx); });
$('bugs').addEventListener('click', e => {
  const b = e.target.closest('button[data-demo]'); if (!b) return;
  Object.keys(bugs).forEach(k => { bugs[k] = false; $('bug-' + k).checked = false; });
  bugs[b.dataset.b] = true; $('bug-' + b.dataset.b).checked = true;
  load(b.dataset.demo);
  const w = run.steps.findIndex(s => s.warn); go(w >= 0 ? w : 0);
  $('sim').scrollIntoView({ behavior: 'smooth' });
});
document.querySelectorAll('[data-load]').forEach(b => b.onclick = () => { load(b.dataset.load); $('sim').scrollIntoView({ behavior: 'smooth' }); });

// ---------- big picture ----------
$('memcrash').onclick = () => { const c = $('memwrap').classList.toggle('crashed'); $('memcrash').textContent = c ? 'Restore' : 'Crash'; };

// ---------- concepts ----------
const GLOS = [
  ['LSN', 'Log sequence number. Every record gets one, and they only increase, so a bigger LSN is a later record. LSN 0 is reserved for the master record.'],
  ['prevLSN', 'Stored in each transaction record: the LSN of the same transaction\'s previous record (0 for its first). These form a backward chain per transaction that rollback and undo walk. The coloured arcs above the tape.'],
  ['lastLSN', 'In the transaction table: the transaction\'s newest record, the head of its chain. Every new record uses it as prevLSN, then replaces it.'],
  ['pageLSN', 'Stamped on each page: the LSN of the last record that changed it. If pageLSN ≥ a record\'s LSN, the page already contains that change, which is redo\'s third check.'],
  ['recLSN', 'In the dirty page table: the first record that dirtied the page since it was last written to disk. Anything earlier is already on disk. Redo starts at the smallest recLSN.'],
  ['flushedLSN', 'Everything in the log up to here is on disk. commit pushes it forward; a crash loses everything after it.'],
  ['CLR and undoNextLSN', 'A compensation log record describes an undo (for an update, it writes the before bytes back). Its undoNextLSN is the next record of the transaction that still needs undoing, the prevLSN of the record it reversed. CLRs are redone but never undone, so a crash mid-rollback never undoes anything twice. The dashed arcs below the tape.'],
  ['Checkpoint and master record', 'A BeginCheckpoint record, then EndCheckpoint record(s) holding copies of the DPT and transaction table. The master record at LSN 0 holds the LSN of the latest complete checkpoint\'s Begin, which is where analysis starts.']
];
$('glos').innerHTML = GLOS.map(([t, d]) => `<div class="panel"><h3>${esc(t)}</h3><p style="margin:0">${esc(d)}</p></div>`).join('');
const RT = [['MasterLogRecord', 'no', 'no', 'no', 'only at LSN 0, never scanned'], ['BeginCheckpoint', 'no', 'no', 'no', 'nothing'], ['EndCheckpoint', 'no', 'no', 'no', 'merge snapshot; checkpoint recLSN wins'], ['UpdatePage', 'yes', 'yes', 'yes', 'putIfAbsent(page, LSN)'], ['UndoUpdatePage (CLR)', 'yes', 'no', 'yes', 'putIfAbsent(page, LSN)'], ['AllocPage', 'yes', 'yes', 'yes', 'nothing'], ['UndoAllocPage (CLR)', 'yes', 'no', 'yes', 'remove page'], ['FreePage', 'yes', 'yes', 'yes', 'remove page'], ['UndoFreePage (CLR)', 'yes', 'no', 'yes', 'nothing'], ['Alloc/Free/UndoAlloc/UndoFree Part', 'yes', 'Alloc, Free only', 'yes', 'nothing'], ['Commit, Abort, End', 'yes', 'no', 'no', 'nothing (status changes)']];
$('rtypes').querySelector('tbody').innerHTML = RT.map(r => '<tr>' + r.map((c, i) => `<td>${i === 0 ? '<span class="mono">' + esc(c) + '</span>' : esc(c)}</td>`).join('') + '</tr>').join('');

// ---------- functions ----------
let curFn = 'logPageWrite';
$('flist').innerHTML = FN_ORDER.concat(['restart']).map(k => `<button data-f="${k}">${k}</button>`).join('');
$('flist').addEventListener('click', e => { const b = e.target.closest('button'); if (b) showFn(b.dataset.f); });
function exFor(fn, n) { return FN[fn].ex.find(([a, b]) => n >= a && n <= b); }
function showFn(fn, sel) {
  curFn = fn; const f = FN[fn], c = CODE[fn];
  document.querySelectorAll('#flist button').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === fn));
  $('ftask').textContent = f.task; $('fname').textContent = fn + '()'; $('fsum').textContent = f.sum;
  $('fcode').innerHTML = codeHTML(fn, c.start, c.start + c.lines.length - 1, null, sel);
  const first = sel ? exFor(fn, sel[0]) : null;
  $('fexpl').innerHTML = first ? explHTML(first) : '<p class="small" style="margin:0">Click a line of code to see what it does and why it is there.</p>' + (f.points.length ? '<h4 style="margin:12px 0 6px">What a good walkthrough mentions</h4><ul style="margin:0;padding-left:20px">' + f.points.map(p => `<li>${esc(p)}</li>`).join('') + '</ul>' : '');
  $('fqs').innerHTML = f.qs.concat(fn === 'logPageWrite' ? GENERAL_QS : []).map(([q, a]) => `<details class="qa"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('') || '<p class="small">Provided code: you won\'t be asked to walk through it, but know what it calls.</p>';
  if (sel) document.getElementById('functions').scrollIntoView({ behavior: 'smooth' });
}
function explHTML(x) { return `<div class="chip">lines ${x[0]}${x[1] !== x[0] ? '–' + x[1] : ''}${isProv(curFn, x[0]) ? ' · provided' : ''}</div><p style="margin:8px 0 0">${esc(x[2])}</p>`; }
$('fcode').addEventListener('click', e => {
  const l = e.target.closest('.ln'); if (!l) return;
  const x = exFor(curFn, +l.dataset.n);
  document.querySelectorAll('#fcode .ln').forEach(d => d.classList.toggle('sel', x && +d.dataset.n >= x[0] && +d.dataset.n <= x[1]));
  $('fexpl').innerHTML = x ? explHTML(x) : '<p class="small" style="margin:0">Structural line (brace, blank or comment). Click a statement.</p>';
});

// ---------- checkpoint packer ----------
const fits = (d, t) => 5 + 16 * d + 17 * t <= 4096;
function pack() {
  const D = +$('pkD').value, T = +$('pkT').value, clr = $('pkClear').checked;
  $('pkDv').textContent = D; $('pkTv').textContent = T;
  const recs = []; let cd = 0, ct = 0;
  for (let i = 0; i < D; i++) { if (!fits(cd + 1, ct)) { recs.push([cd, ct]); cd = 0; ct = 0; } cd++; }
  for (let i = 0; i < T; i++) { if (!fits(cd, ct + 1)) { recs.push([cd, ct]); cd = 0; ct = 0; } ct++; }
  recs.push([cd, ct]);
  const n = recs.length;
  $('recs').innerHTML = recs.map(([d, t], i) => {
    const wiped = clr && i < n - 1;
    const sd = wiped ? 0 : d, st = wiped ? 0 : t, bytes = 5 + 16 * sd + 17 * st;
    return `<div class="rec${wiped ? ' bad' : ''}"><div class="bar" role="img" aria-label="${bytes} of 4096 bytes used"><span style="height:${16 * sd / 4096 * 100}%;background:var(--sky)"></span><span style="height:${17 * st / 4096 * 100}%;background:var(--pink)"></span></div><div class="mono" style="margin-top:6px">End #${i + 1}</div><div class="small">${sd} DPT + ${st} txn</div><div class="small">${bytes} B${wiped ? '<br><span style="color:var(--pink)">emptied by .clear()</span>' : ''}</div></div>`;
  }).join('');
  $('pkmsg').innerHTML = clr && n > 1
    ? `If the log kept the record objects, the ${n - 1} earlier End record${n > 2 ? 's' : ''} would point at the very map your loop then clears and refills, and would carry none of ${n > 2 ? 'their' : 'its'} entries. RookieDB's appendToLog happens to copy each record to bytes first (LogManager.java line 79), so its log would survive; the record objects still wouldn't. <code>new HashMap&lt;&gt;()</code> is right either way.`
    : `${n} EndCheckpoint record${n > 1 ? 's' : ''}. The first takes as many DPT entries as fit, then fills leftover space with transactions; a transaction-only record holds at most 240; the final record (written by the skeleton's last lines) takes what remains${D + T === 0 ? ', and is written even though both tables are empty' : ''}.`;
}
['pkD', 'pkT', 'pkClear'].forEach(i => $(i).addEventListener('input', pack));

// ---------- status rank ----------
const STS = ['RUNNING', 'COMMITTING', 'ABORTING', 'RECOVERY_ABORTING', 'COMPLETE'];
const rk = s => s === 'RUNNING' ? 0 : s === 'COMPLETE' ? 2 : 1;
$('srA').innerHTML = STS.filter(s => s !== 'ABORTING' && s !== 'COMPLETE').map(s => `<option>${s}</option>`).join('');
$('srB').innerHTML = STS.filter(s => s !== 'RECOVERY_ABORTING' && s !== 'COMPLETE').map(s => `<option>${s}</option>`).join('');
$('srA').value = 'RECOVERY_ABORTING'; $('srB').value = 'RUNNING';
function sr() {
  const a = $('srA').value, b = $('srB').value;
  let m;
  if (rk(b) > rk(a)) m = `Rank ${rk(b)} > ${rk(a)}: the checkpoint is more advanced, so take it` + (b === 'ABORTING' ? ', translated to <b>RECOVERY_ABORTING</b> because restart undo, not end(), will roll it back.' : `: status becomes <b>${b}</b>.`);
  else if (rk(b) === rk(a)) m = `Both rank ${rk(a)}: not more advanced, keep <b>${a}</b>. (A transaction can't go from ${a} to ${b} anyway; once it decides to commit or abort it only moves to COMPLETE.)`;
  else m = `Rank ${rk(b)} < ${rk(a)}: the checkpoint is stale (its snapshot was copied before the scan saw this transaction move on). Keep <b>${a}</b>.`;
  $('srOut').innerHTML = m;
}
$('srA').onchange = sr; $('srB').onchange = sr;
$('srA').parentElement.insertAdjacentHTML('beforeend', '<p class="small" style="margin:6px 0 0">Analysis never holds ABORTING (it translates it), and COMPLETE transactions are removed.</p>');

// ---------- mock walkthrough ----------
let mk = null;
function shuffle(a, n) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, n); }
function newMock() {
  const pool = FN_ORDER.filter(f => f !== 'statusRank');
  mk = shuffle(pool, 2).map(f => ({ f, qs: shuffle(FN[f].qs, 2), walk: 0, q: [null, null], shown: [false, false] }));
  renderMock();
}
function renderMock() {
  $('mkBody').innerHTML = mk.map((m, i) => {
    const c = CODE[m.f];
    return `<div class="panel" style="margin-bottom:16px"><h3 class="mono" style="margin-top:0">${i + 1}. ${m.f}()</h3>
      <p><b>Part 1, show us your code (1 pt).</b> Scroll through it and narrate each block out loud. Then tick what you actually said.</p>
      <details open><summary class="small" style="cursor:pointer;padding:10px 0">Your code (collapse to test yourself)</summary><div class="code">${codeHTML(m.f, c.start, c.start + c.lines.length - 1)}</div></details>
      <div class="pts">${FN[m.f].points.map((p, j) => `<label><input type="checkbox" data-m="${i}" data-p="${j}">${esc(p)}</label>`).join('')}</div>
      <p class="small">Part 1 scores 1 point when you covered at least ${Math.ceil(FN[m.f].points.length * .75)} of ${FN[m.f].points.length}.</p>
      <p style="margin-top:14px"><b>Part 2, discussion (2 pts).</b></p>
      ${m.qs.map((q, j) => `<div style="margin:12px 0"><p><b>Q${j + 1}.</b> ${esc(q[0])}</p><textarea aria-label="Your answer" placeholder="Answer first, then reveal"></textarea>
        <div class="row" style="margin-top:8px"><button data-rv="${i}-${j}">${m.shown[j] ? 'Hide' : 'Reveal'} model answer</button></div>
        ${m.shown[j] ? `<p style="margin-top:10px;color:var(--mute)">${esc(q[1])}</p><div class="row" role="group" aria-label="Self grade">${[[1, 'Got it'], [0.5, 'Partly'], [0, 'Missed it']].map(([v, l]) => `<button data-g="${i}-${j}-${v}" aria-pressed="${m.q[j] === v}">${l}</button>`).join('')}</div>` : ''}</div>`).join('')}
    </div>`;
  }).join('');
  mk.forEach((m, i) => document.querySelectorAll(`[data-m="${i}"]`).forEach(cb => cb.checked = !!(m.ticks && m.ticks[cb.dataset.p])));
  score();
}
function score() {
  let s = 0;
  mk.forEach(m => { const n = Object.values(m.ticks || {}).filter(Boolean).length; if (n >= Math.ceil(FN[m.f].points.length * .75)) s += 1; m.q.forEach(v => s += v || 0); });
  $('mkScore').textContent = s;
}
$('mkNew').onclick = newMock;
$('mkBody').addEventListener('change', e => { const t = e.target; if (t.dataset.m == null) return; const m = mk[+t.dataset.m]; m.ticks = m.ticks || {}; m.ticks[t.dataset.p] = t.checked; score(); });
$('mkBody').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const texts = [...document.querySelectorAll('#mkBody textarea')].map(t => t.value);
  if (b.dataset.rv) { const [i, j] = b.dataset.rv.split('-').map(Number); mk[i].shown[j] = !mk[i].shown[j]; }
  else if (b.dataset.g) { const [i, j, v] = b.dataset.g.split('-'); mk[+i].q[+j] = +v; }
  else return;
  renderMock();
  document.querySelectorAll('#mkBody textarea').forEach((t, k) => t.value = texts[k] || '');
});

// ---------- cheat copy ----------
$('cheatCopy').onclick = () => {
  const txt = [...document.querySelectorAll('#cheatBody .panel')].map(p => p.querySelector('h3').textContent + '\n' + [...p.querySelectorAll('li')].map((l, i) => (p.querySelector('ol') ? (i + 1) + '. ' : '- ') + l.textContent).join('\n')).join('\n\n');
  navigator.clipboard.writeText(txt).then(() => $('cheatCopy').textContent = 'Copied', () => $('cheatCopy').textContent = 'Copy blocked here');
};

// ---------- boot ----------
load('ex1');
showFn(location.hash.startsWith('#fn-') && FN[location.hash.slice(4)] ? location.hash.slice(4) : 'logPageWrite');
pack(); sr(); newMock();
}
