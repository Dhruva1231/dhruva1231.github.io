// A small ARIES engine that follows Dhruva's ARIESRecoveryManager line by line.
// Each function is a generator; every `yield` becomes one step in the simulator.
const ENGINE = (() => {
  const VALS = 'abcdefghijklmnop';
  let S, STEPS, B, L, phase;

  const clone = o => JSON.parse(JSON.stringify(o));
  function fresh(step) {
    return { log: [], lost: [], flushed: 0, master: 0, next: step, step, tt: {}, dpt: {}, buf: {}, disk: {},
      toUndo: null, ended: null, crashAt: null, pending: null, writes: {}, done: false };
  }
  function snap(meta) { STEPS.push(Object.assign({ phase, S: clone(S) }, meta)); }
  function rec(r) { return S.log.find(x => x.lsn === r); }
  function append(r, lsn) {
    r.lsn = lsn != null ? lsn : S.next;
    S.next = r.lsn + S.step;
    S.log.push(r);
    return r.lsn;
  }
  function flushTo(l) { if (l > S.flushed) S.flushed = l; }
  function fetch(p) {
    if (!S.buf[p]) {
      const d = S.disk[p] || { val: ['0', '0'], plsn: 0 };
      S.buf[p] = { val: d.val.slice(), plsn: d.plsn, dirty: false };
    }
    return S.buf[p];
  }
  // what a page-change record's redo() does: write bytes, stamp pageLSN, and the
  // buffer manager reports the page dirty (dirtyPage: putIfAbsent then min).
  function apply(r) {
    const pg = fetch(r.page);
    pg.val[r.off] = r.after; pg.plsn = r.lsn; pg.dirty = true;
    if (S.dpt[r.page] == null) S.dpt[r.page] = r.lsn;
  }
  function makeCLR(r, lastLSN) {
    return { type: 'UNDO_UPDATE_PAGE', txn: r.txn, page: r.page, off: r.off, prev: lastLSN, undoNext: r.prev, before: r.after, after: r.before, undoes: r.lsn };
  }
  const undoable = r => r.type === 'UPDATE_PAGE';
  const redoable = r => r.type === 'UPDATE_PAGE' || r.type === 'UNDO_UPDATE_PAGE';
  function startTxn(t) { S.tt[t] = { status: 'RUNNING', lastLSN: 0, sps: {} }; }

  // ---------- forward processing ----------
  function* logPageWrite(t, p, o, lsn) {
    if (!S.tt[t]) { startTxn(t); }
    const pg = fetch(p);
    const e = S.tt[t];
    S.writes[t] = (S.writes[t] || 0) + 1;
    const v = 'T' + t + VALS[(S.writes[t] - 1) % 16];
    const r = { type: 'UPDATE_PAGE', txn: t, page: p, off: o, prev: e.lastLSN, before: pg.val[o], after: v };
    const num = append(r, lsn);
    e.lastLSN = num;
    yield { fn: 'logPageWrite', lines: [251, 254], hl: num,
      msg: `T${t} is about to write "${v}" into slot ${o} of P${p}. Update record @${num} is appended with prevLSN ${r.prev}${r.prev === 0 ? ' (its first record)' : ''}, before "${r.before}", after "${v}". T${t}.lastLSN becomes ${num}.` };
    let note;
    if (B.put) { const old = S.dpt[p]; S.dpt[p] = num; note = old != null ? `BUG (put): P${p}'s recLSN was ${old} and is now overwritten with ${num}. Redo will think every change to P${p} before ${num} is already on disk.` : `P${p} was clean, so it enters the DPT with recLSN ${num}.`; }
    else if (S.dpt[p] == null) { S.dpt[p] = num; note = `P${p} was clean, so putIfAbsent adds it with recLSN ${num}.`; }
    else note = `P${p} is already dirty with recLSN ${S.dpt[p]}; putIfAbsent leaves it, because recLSN must be the first record that dirtied the page.`;
    pg.val[o] = v; pg.plsn = num; pg.dirty = true;
    yield { fn: 'logPageWrite', lines: [255, 256], hl: num, warn: B.put && note.startsWith('BUG'), msg: note + ` The buffer manager then writes the bytes and stamps pageLSN ${num} on P${p} (in memory only).` };
  }
  function* commit(t, lsn) {
    const e = S.tt[t];
    const num = append({ type: 'COMMIT', txn: t, prev: e.lastLSN }, lsn);
    e.lastLSN = num;
    yield { fn: 'commit', lines: [97, 100], hl: num, msg: `Commit record @${num} for T${t}, prevLSN ${rec(num).prev}. It is only in the in-memory log tail so far.` };
    if (!B.noflush) { flushTo(num); }
    e.status = 'COMMITTING';
    L.acked[t] = true;
    yield { fn: 'commit', lines: [101, 103], hl: num, warn: B.noflush,
      msg: B.noflush ? `BUG (no flush): commit returns and T${t} is told it committed, but flushedLSN is still ${S.flushed}. A crash now loses the commit record.` : `flushToLSN(${num}): everything up to the commit record is now on disk, so the commit is durable. Status COMMITTING. Data pages stay in memory (NO-FORCE).` };
  }
  function* abort(t, lsn) {
    const e = S.tt[t];
    const num = append({ type: 'ABORT', txn: t, prev: e.lastLSN }, lsn);
    e.lastLSN = num; e.status = 'ABORTING';
    yield { fn: 'abort', lines: [119, 124], hl: num, msg: `Abort record @${num} for T${t}, prevLSN ${rec(num).prev}. Status ABORTING. Nothing is undone yet, and nothing is flushed.` };
  }
  function* rollbackToLSN(t, target, limit) {
    const e = S.tt[t];
    const last = rec(e.lastLSN);
    let cur = last.undoNext != null ? last.undoNext : last.lsn;
    yield { fn: 'rollbackToLSN', lines: [174, 179], hl: last.lsn, cur,
      msg: `Roll T${t} back to LSN ${target}. Its newest record is @${last.lsn}${last.undoNext != null ? `, a CLR, so start at its undoNextLSN ${last.undoNext}` : ''}; currentLSN = ${cur}.` };
    let n = 0;
    while (B.ge ? cur >= target : cur > target) {
      const r = rec(cur);
      if (undoable(r)) {
        if (limit != null && n >= limit) return 'cut';
        const clr = makeCLR(r, e.lastLSN);
        const c = append(clr);
        e.lastLSN = c;
        apply(clr);
        n++;
        const bad = cur <= target;
        yield { fn: 'rollbackToLSN', lines: [185, 189], hl: c, cur, warn: bad,
          msg: `@${cur} is an update, so undo() builds CLR @${c} (prevLSN ${clr.prev}, undoNextLSN ${clr.undoNext}); it is appended, T${t}.lastLSN = ${c}, and clr.redo() writes "${clr.after}" back into slot ${clr.off} of P${clr.page}.` + (bad ? ` BUG (≥): @${cur} is the savepoint's own record. It was written before the savepoint and should have stayed.` : '') };
      } else {
        yield { fn: 'rollbackToLSN', lines: [183, 185], hl: cur, cur, msg: `@${cur} is a ${r.type} record, which is not undoable. Nothing to write.` };
      }
      const nx = r.undoNext != null ? r.undoNext : r.prev;
      yield { fn: 'rollbackToLSN', lines: [192, 196], hl: cur, cur: nx,
        msg: r.undoNext != null ? `@${cur} is a CLR, so jump to its undoNextLSN ${nx}, skipping what it already undid.` : `Step back along prevLSN to ${nx}.` + (nx > target || (B.ge && nx >= target) ? '' : ` ${nx} is not > ${target}, so the loop stops.`) };
      cur = nx;
    }
    return 'ok';
  }
  function* end(t, lsn, limit) {
    const e = S.tt[t];
    if (B.endFirst && e.status === 'ABORTING' && limit == null) {
      const num = append({ type: 'END', txn: t, prev: e.lastLSN });
      e.lastLSN = num;
      yield { fn: 'end', lines: [148, 150], hl: num, warn: true, msg: `BUG (End before rollback): End @${num} is written now, pointing at the Abort record. The CLRs that follow come after the End in the log, and if the system crashed analysis would see them after T${t}'s End and resurrect it.` };
      yield* rollbackToLSN(t, 0);
      e.status = 'COMPLETE'; delete S.tt[t];
      if (L.alive[t]) L.alive[t].forEach(w => w.dead = true);
      yield { fn: 'end', lines: [151, 153], hl: num, warn: true, msg: `T${t} removed. Look at the tape: its End record sits before its CLRs.` };
      return;
    }
    if (e.status === 'ABORTING') {
      yield { fn: 'end', lines: [142, 146], hl: e.lastLSN, msg: `T${t} is ABORTING, so end() first calls rollbackToLSN(T${t}, 0).` };
      const res = yield* rollbackToLSN(t, 0, limit);
      if (res === 'cut') {
        yield { fn: 'end', lines: [145, 145], hl: e.lastLSN, warn: false, msg: `The rollback has written ${limit} CLR${limit > 1 ? 's' : ''} and is still going when the system crashes. No End record was written.` };
        return;
      }
    }
    const num = append({ type: 'END', txn: t, prev: e.lastLSN }, lsn);
    e.lastLSN = num; e.status = 'COMPLETE'; delete S.tt[t];
    if (L.alive[t]) { if (!L.acked[t]) L.alive[t].forEach(w => w.dead = true); }
    const pr = rec(rec(num).prev);
    yield { fn: 'end', lines: [148, 153], hl: num, msg: `End record @${num} (prevLSN ${rec(num).prev}${pr && pr.type === 'UNDO_UPDATE_PAGE' ? ', the newest CLR' : ''}). T${t} is COMPLETE and leaves the transaction table.` };
  }
  function* savepoint(t, name) {
    if (!S.tt[t]) startTxn(t);
    S.tt[t].sps[name] = S.tt[t].lastLSN;
    L.sp[t + name] = (L.alive[t] || []).length;
    yield { fn: 'savepoint', lines: null, hl: S.tt[t].lastLSN, msg: `savepoint (provided): T${t} stores "${name}" → its lastLSN, ${S.tt[t].lastLSN}. No log record is written.` };
  }
  function* rbsp(t, name) {
    const lsn = S.tt[t].sps[name];
    yield { fn: 'rollbackToSavepoint', lines: [427, 434], hl: lsn, msg: `getSavepoint("${name}") = ${lsn}. Undo everything T${t} did strictly after @${lsn}; status stays ${S.tt[t].status}.` };
    yield* rollbackToLSN(t, lsn);
    const keep = L.sp[t + name] || 0;
    (L.alive[t] || []).forEach((w, i) => { if (i >= keep) w.dead = true; });
  }
  function* checkpoint(isRestart) {
    const b = append({ type: 'BEGIN_CKPT' });
    yield { fn: 'checkpoint', lines: [453, 458], hl: b, msg: `${isRestart ? 'restart() finishes with a checkpoint. ' : ''}BeginCheckpoint @${b}.` };
    const dpt = clone(S.dpt), tt = {};
    Object.keys(S.tt).forEach(k => tt[k] = [S.tt[k].status, S.tt[k].lastLSN]);
    const en = append({ type: 'END_CKPT', dpt, tt });
    yield { fn: 'checkpoint', lines: [462, 487], hl: en, msg: `Copy ${Object.keys(dpt).length} DPT entr${Object.keys(dpt).length === 1 ? 'y' : 'ies'} then ${Object.keys(tt).length} transaction entr${Object.keys(tt).length === 1 ? 'y' : 'ies'}. They fit in one record, so only the final EndCheckpoint @${en} is written.` };
    flushTo(en); S.master = b;
    yield { fn: 'checkpoint', lines: [489, 498], hl: 0, msg: `Flush the log through @${en}, then rewrite the master record: it now points to @${b}.` };
  }
  function* ckptBegin(lsn) {
    const b = append({ type: 'BEGIN_CKPT' }, lsn);
    const tt = {};
    Object.keys(S.tt).forEach(k => tt[k] = [S.tt[k].status, S.tt[k].lastLSN]);
    S.pending = { b, dpt: clone(S.dpt), tt };
    yield { fn: 'checkpoint', lines: [453, 487], hl: b, msg: `BeginCheckpoint @${b}. The tables are copied now, but other transactions keep running before the End record is written: a fuzzy checkpoint.` };
  }
  function* ckptEnd(lsn) {
    const p = S.pending;
    const en = append({ type: 'END_CKPT', dpt: p.dpt, tt: p.tt }, lsn);
    flushTo(en); S.master = p.b; S.pending = null;
    yield { fn: 'checkpoint', lines: [489, 498], hl: en, msg: `EndCheckpoint @${en} carries the snapshot taken at @${p.b}, which is now stale. Log flushed; master → ${p.b}.` };
  }
  function* flushPage(p) {
    const pg = S.buf[p];
    const was = S.flushed;
    flushTo(pg.plsn);
    S.disk[p] = { val: pg.val.slice(), plsn: pg.plsn };
    pg.dirty = false; delete S.dpt[p];
    yield { fn: 'buffer manager', lines: null, hl: pg.plsn, msg: `The buffer manager writes P${p} to disk ("${pg.val.join(' | ')}", pageLSN ${pg.plsn}). WAL first: pageFlushHook flushes the log to ${pg.plsn}${was >= pg.plsn ? ' (already done)' : ''}. diskIOHook removes P${p} from the DPT.` };
  }
  function* flushLog() {
    const l = S.log.length ? S.log[S.log.length - 1].lsn : 0;
    flushTo(l);
    yield { fn: 'log manager', lines: null, hl: l, msg: `The log tail reaches disk (a log page filled up, or another transaction committed). flushedLSN = ${l}.` };
  }
  function* crash() {
    S.crashAt = S.log.length ? S.log[S.log.length - 1].lsn : 0;
    S.lost = S.log.filter(r => r.lsn > S.flushed);
    S.log = S.log.filter(r => r.lsn <= S.flushed);
    S.next = (S.log.length ? S.log[S.log.length - 1].lsn : 0) + S.step;
    S.tt = {}; S.dpt = {}; S.buf = {}; S.pending = null;
    phase = 'crash';
    yield { fn: 'crash', lines: null, hl: null, warn: S.lost.length > 0,
      msg: `Crash. Memory is gone: buffer pool, transaction table, DPT${S.lost.length ? `, and the unflushed log tail (${S.lost.map(r => '@' + r.lsn).join(', ')} never reached disk)` : ''}. Only the disk copy of each page and the log up to ${S.flushed} survive.` };
  }

  // ---------- restart ----------
  function rank(s) { return s === 'RUNNING' ? 0 : s === 'COMPLETE' ? 2 : 1; }
  function* analysis() {
    phase = 'analysis';
    S.ended = [];
    yield { fn: 'restartAnalysis', lines: [603, 613], hl: 0, msg: `Read the master record: the last checkpoint begins at @${S.master}. Scan forward from there.` };
    const recs = S.log.filter(r => r.lsn >= S.master && r.lsn > 0);
    for (const r of recs) {
      const said = [];
      let lines = [613, 617];
      if (r.txn != null) {
        if (!S.tt[r.txn]) { startTxn(r.txn); said.push(`T${r.txn} isn't in the table, so add it (RUNNING)`); }
        S.tt[r.txn].lastLSN = r.lsn;
        said.push(`T${r.txn}.lastLSN = ${r.lsn}`);
        lines = [619, 627];
      }
      if (r.type === 'UPDATE_PAGE' || r.type === 'UNDO_UPDATE_PAGE') {
        if (S.dpt[r.page] == null) { S.dpt[r.page] = r.lsn; said.push(`P${r.page} may be dirty: add it with recLSN ${r.lsn}`); }
        else said.push(`P${r.page} is already in the DPT, so putIfAbsent keeps recLSN ${S.dpt[r.page]}`);
        lines = [619, 632];
      }
      if (r.type === 'COMMIT') { S.tt[r.txn].status = 'COMMITTING'; said.push(`commit seen: COMMITTING`); lines = [639, 643]; }
      if (r.type === 'ABORT') { S.tt[r.txn].status = 'RECOVERY_ABORTING'; said.push(`abort seen: RECOVERY_ABORTING`); lines = [645, 649]; }
      if (r.type === 'END') { delete S.tt[r.txn]; S.ended.push(r.txn); said.push(`End seen: clean up, COMPLETE, remove T${r.txn}, add it to endedTransactions`); lines = [651, 658]; }
      if (r.type === 'BEGIN_CKPT') { said.push('BeginCheckpoint: nothing to do'); }
      if (r.type === 'END_CKPT') {
        yield* endCkpt(r);
        continue;
      }
      yield { fn: 'restartAnalysis', lines, hl: r.lsn, msg: `@${r.lsn} ${r.type}${r.txn != null ? ' T' + r.txn : ''}: ` + said.join('; ') + '.' };
    }
    const ks = Object.keys(S.tt).map(Number);
    if (!ks.length) yield { fn: 'restartAnalysis', lines: [702, 722], hl: null, msg: 'End of the log. The transaction table is empty, so there is nothing to finish or abort.' };
    for (const t of ks) {
      const e = S.tt[t];
      if (e.status === 'COMMITTING') {
        const n = append({ type: 'END', txn: t, prev: e.lastLSN });
        delete S.tt[t];
        yield { fn: 'restartAnalysis', lines: [708, 714], hl: n, msg: `T${t} is COMMITTING: a winner. Its commit is durable; only the End record is missing. Write End @${n} (prevLSN ${rec(n).prev}) and remove it.` };
      } else if (e.status === 'RUNNING') {
        e.status = 'RECOVERY_ABORTING';
        const n = append({ type: 'ABORT', txn: t, prev: e.lastLSN });
        e.lastLSN = n;
        yield { fn: 'restartAnalysis', lines: [716, 721], hl: n, msg: `T${t} is RUNNING: it never committed, so it is a loser. RECOVERY_ABORTING, Abort @${n} (prevLSN ${rec(n).prev}), lastLSN = ${n}.` };
      } else {
        yield { fn: 'restartAnalysis', lines: [702, 707], hl: e.lastLSN, msg: `T${t} is already RECOVERY_ABORTING: nothing to do here, restartUndo will roll it back.` };
      }
    }
  }
  function* endCkpt(r) {
    const said = [];
    const pages = Object.keys(r.dpt).map(Number);
    if (B.noCkDPT) said.push(`BUG: the checkpoint's DPT is ignored, so ${pages.map(p => 'P' + p + ':' + r.dpt[p]).join(', ') || 'nothing'} is never added`);
    else for (const p of pages) { const old = S.dpt[p]; S.dpt[p] = r.dpt[p]; said.push(old == null ? `put P${p}:${r.dpt[p]} (the scan never saw it)` : old === r.dpt[p] ? `P${p}:${r.dpt[p]} unchanged` : `P${p} recLSN ${old} → ${r.dpt[p]} (checkpoint wins)`); }
    yield { fn: 'restartAnalysis', lines: [660, 667], hl: r.lsn, warn: B.noCkDPT && pages.length > 0, msg: `@${r.lsn} EndCheckpoint, DPT half: ` + (said.join('; ') || 'empty') + '.' };
    for (const k of Object.keys(r.tt)) {
      const t = Number(k);
      const [cs, cl] = r.tt[k];
      if (!B.noEnded && S.ended.indexOf(t) >= 0) {
        yield { fn: 'restartAnalysis', lines: [669, 674], hl: r.lsn, msg: `Snapshot lists T${t} (${cs}, ${cl}), but T${t} is in endedTransactions: it ended after the snapshot was taken. Skip it.` };
        continue;
      }
      const s2 = [];
      const was = !!S.tt[t];
      if (!S.tt[t]) { startTxn(t); s2.push(`add T${t}`); }
      const e = S.tt[t];
      if (cl >= e.lastLSN) { s2.push(`lastLSN ${e.lastLSN} → ${cl}`); e.lastLSN = cl; } else s2.push(`checkpoint lastLSN ${cl} < our ${e.lastLSN}, keep ${e.lastLSN}`);
      if (B.noRank || rank(cs) > rank(e.status)) {
        const ns = cs === 'ABORTING' ? 'RECOVERY_ABORTING' : cs;
        s2.push(`status ${e.status} → ${ns}${B.noRank && rank(cs) < rank(e.status) ? ' (BUG: moved backwards)' : ''}`); e.status = ns;
      } else s2.push(`checkpoint status ${cs} is not more advanced than ${e.status}: keep ${e.status}`);
      yield { fn: 'restartAnalysis', lines: [675, 696], hl: r.lsn, warn: (B.noEnded && S.ended.indexOf(t) >= 0) || s2.some(x => x.includes('BUG')),
        msg: `Snapshot entry T${t} (${cs}, ${cl}): ` + s2.join('; ') + '.' + (B.noEnded && S.ended.indexOf(t) >= 0 ? ` BUG: T${t} already ended, and has just been brought back.` : '') };
    }
  }
  function* redo() {
    phase = 'redo';
    const vals = Object.values(S.dpt);
    if (!vals.length) { yield { fn: 'restartRedo', lines: [741, 743], hl: null, msg: 'The DPT is empty, so no page can be missing a change. Return.' }; return; }
    const start = Math.min.apply(null, vals);
    yield { fn: 'restartRedo', lines: [745, 753], hl: start, msg: `Smallest recLSN in the DPT is ${start}: the oldest change that might not be on disk. Scan from @${start}.` };
    for (const r of S.log.filter(x => x.lsn >= start)) {
      if (!redoable(r)) { yield { fn: 'restartRedo', lines: [759, 759], hl: r.lsn, checks: [['redoable?', false]], msg: `@${r.lsn} ${r.type} is not redoable: skip.` }; continue; }
      const checks = [['redoable?', true], ['page change', true]];
      const inD = S.dpt[r.page] != null;
      checks.push([`P${r.page} in DPT?`, inD]);
      if (!inD) { yield { fn: 'restartRedo', lines: [777, 779], hl: r.lsn, checks, msg: `@${r.lsn}: P${r.page} is not in the DPT, so it isn't dirty; this change is on disk. Skip.` }; continue; }
      const ge = r.lsn >= S.dpt[r.page];
      checks.push([`${r.lsn} ≥ recLSN ${S.dpt[r.page]}?`, ge]);
      if (!ge) { yield { fn: 'restartRedo', lines: [779, 781], hl: r.lsn, checks, msg: `@${r.lsn} is before P${r.page}'s recLSN ${S.dpt[r.page]}: it was on disk before the page was last dirtied. Skip.` }; continue; }
      const pg = fetch(r.page);
      const lt = pg.plsn < r.lsn;
      checks.push([`pageLSN ${pg.plsn} < ${r.lsn}?`, lt]);
      if (!lt) { yield { fn: 'restartRedo', lines: [782, 791], hl: r.lsn, checks, msg: `Fetch P${r.page} (pin, read pageLSN ${pg.plsn}, unpin). ${pg.plsn} ≥ ${r.lsn}: the page already has this change. Skip.` }; continue; }
      apply(r);
      yield { fn: 'restartRedo', lines: [782, 791], hl: r.lsn, checks, msg: `Fetch P${r.page}: pageLSN was below ${r.lsn}, so the change is missing. Redo it: slot ${r.off} of P${r.page} = "${r.after}", pageLSN ${r.lsn}.${r.type === 'UNDO_UPDATE_PAGE' ? ' This is a CLR: repeating history includes the undo work done before the crash.' : ''}${L.loser(r.txn) ? ` T${r.txn} is a loser, and it is still redone.` : ''}` };
    }
    S.done = 'redo';
  }
  function* cleanDPT() {
    const gone = [];
    for (const p of Object.keys(S.dpt)) { if (!(S.buf[p] && S.buf[p].dirty)) { gone.push('P' + p); delete S.dpt[p]; } }
    yield { fn: 'restart', lines: [543, 544], hl: null, msg: `restart() (provided) cleans the DPT: pages that aren't actually dirty in the buffer leave it. ${gone.length ? 'Removed ' + gone.join(', ') + '.' : 'Nothing to remove.'}` };
  }
  function* undo() {
    phase = 'undo';
    S.toUndo = {};
    for (const k of Object.keys(S.tt)) if (S.tt[k].status === 'RECOVERY_ABORTING') S.toUndo[k] = S.tt[k].lastLSN;
    yield { fn: 'restartUndo', lines: [815, 824], hl: null, msg: Object.keys(S.toUndo).length ? `toUndo = { ${Object.keys(S.toUndo).map(k => 'T' + k + ': ' + S.toUndo[k]).join(', ')} }, each loser's lastLSN.` : 'No RECOVERY_ABORTING transactions: nothing to undo.' };
    while (Object.keys(S.toUndo).length) {
      const ks = Object.keys(S.toUndo);
      let t = ks[0];
      for (let i = 1; i < ks.length; i++) if (S.toUndo[ks[i]] > S.toUndo[t]) t = ks[i];
      const cur = S.toUndo[t], e = S.tt[t], r = rec(cur);
      let m = `Largest pending LSN is ${cur} (T${t}). `;
      let hl = cur;
      if (undoable(r)) {
        const clr = makeCLR(r, e.lastLSN);
        const c = append(clr); e.lastLSN = c; apply(clr); hl = c;
        m += `@${cur} is an update: CLR @${c} (prevLSN ${clr.prev}, undoNextLSN ${clr.undoNext}), redo it so slot ${clr.off} of P${clr.page} = "${clr.after}". `;
      } else m += `@${cur} is ${r.type}, not undoable. `;
      const nx = r.undoNext != null ? r.undoNext : r.prev;
      m += r.undoNext != null ? `Next = its undoNextLSN ${nx} (skips what that CLR already undid).` : `Next = prevLSN ${nx}.`;
      yield { fn: 'restartUndo', lines: undoable(r) ? [826, 845] : [826, 852], hl, cur, msg: m };
      if (nx === 0) {
        const n = append({ type: 'END', txn: +t, prev: e.lastLSN });
        delete S.tt[t]; delete S.toUndo[t];
        yield { fn: 'restartUndo', lines: [854, 860], hl: n, msg: `Next LSN is 0: T${t} is fully undone. End @${n} (prevLSN ${rec(n).prev}), COMPLETE, removed.` };
      } else S.toUndo[t] = nx;
    }
    S.toUndo = null;
  }

  // ---------- driver ----------
  const OPS = {
    write: o => logPageWrite(o.t, o.p, o.o || 0, o.lsn), commit: o => commit(o.t, o.lsn), abort: o => abort(o.t, o.lsn),
    end: o => end(o.t, o.lsn), endHalf: o => end(o.t, null, o.n), sp: o => savepoint(o.t, o.name), rbsp: o => rbsp(o.t, o.name),
    ckpt: () => checkpoint(false), ckB: o => ckptBegin(o.lsn), ckE: o => ckptEnd(o.lsn), flushPage: o => flushPage(o.p), flushLog: () => flushLog()
  };
  function run(ops, cfg) {
    B = cfg.bugs || {}; STEPS = []; phase = 'forward';
    L = { acked: {}, alive: {}, sp: {}, order: [], loser: () => false };
    S = fresh(cfg.step || 10);
    S.log.push({ type: 'MASTER', lsn: 0 });
    if (cfg.init !== false) { const g = checkpoint(false); for (const m of g) { } }
    S.log[0].type = 'MASTER';
    snap({ fn: cfg.init !== false ? 'initialize' : 'start', lines: null, hl: null, msg: cfg.init !== false ? 'initialize() (provided) appended the master record and took a checkpoint (@10, @20). The master record points to @10.' : 'The log as it stands before this example begins.' });
    for (const o of ops) {
      if (o.k === 'write') { const w = { t: o.t, p: o.p, o: o.o || 0, dead: false }; (L.alive[o.t] = L.alive[o.t] || []).push(w); L.order.push(w); }
      const g = OPS[o.k](o);
      for (const m of g) snap(m);
      if (o.k === 'write') { const w = L.order[L.order.length - 1]; w.v = S.buf[o.p].val[o.o || 0]; }
    }
    const fwdEnd = STEPS.length;
    if (cfg.crash) {
      for (const m of crash()) snap(m);
      const losers = {};
      L.loser = t => losers[t];
      for (const m of analysis()) snap(m);
      Object.keys(S.tt).forEach(k => losers[k] = true);
      for (const m of redo()) snap(m);
      for (const m of cleanDPT()) snap(m);
      for (const m of undo()) snap(m);
      for (const m of checkpoint(true)) snap(m);
      // verify against what users were told
      const pages = {};
      L.order.forEach(w => pages[w.p] = pages[w.p] || ['0', '0']);
      L.order.forEach(w => { if (!w.dead && L.acked[w.t]) pages[w.p][w.o] = w.v; });
      const res = Object.keys(pages).map(p => {
        const act = S.buf[p] ? S.buf[p].val : S.disk[p] ? S.disk[p].val : ['0', '0'];
        return { p, want: pages[p].join(' | '), got: act.join(' | '), ok: act.join() === pages[p].join() };
      });
      STEPS[STEPS.length - 1].verify = res;
      STEPS[STEPS.length - 1].msg += ' Recovery is complete.';
    }
    return { steps: STEPS, fwdEnd };
  }
  return { run };
})();

const PRESETS = {
  ex1: { name: 'Example 1: full crash and recovery', crash: true, step: 10, ops: [
    { k: 'write', t: 1, p: 1 }, { k: 'write', t: 2, p: 2 }, { k: 'write', t: 1, p: 3 }, { k: 'commit', t: 1 },
    { k: 'write', t: 2, p: 1 }, { k: 'write', t: 3, p: 4 }, { k: 'flushPage', p: 2 }, { k: 'abort', t: 2 },
    { k: 'endHalf', t: 2, n: 1 }, { k: 'flushLog' } ] },
  ex2: { name: 'Example 2: fuzzy checkpoint', crash: true, step: 10, init: false, ops: [
    { k: 'write', t: 5, p: 7, lsn: 5 }, { k: 'write', t: 6, p: 9, lsn: 8 }, { k: 'ckB', lsn: 10 }, { k: 'abort', t: 6, lsn: 12 },
    { k: 'commit', t: 5, lsn: 15 }, { k: 'end', t: 5, lsn: 18 }, { k: 'ckE', lsn: 20 } ] },
  ex3: { name: 'Savepoint, then abort (nested rollback)', crash: false, step: 10, ops: [
    { k: 'write', t: 1, p: 1 }, { k: 'sp', t: 1, name: 's1' }, { k: 'write', t: 1, p: 2 }, { k: 'write', t: 1, p: 3 },
    { k: 'rbsp', t: 1, name: 's1' }, { k: 'write', t: 1, p: 4 }, { k: 'abort', t: 1 }, { k: 'end', t: 1 } ] },
  putDemo: { name: 'Demo: put instead of putIfAbsent', crash: true, step: 10, ops: [
    { k: 'write', t: 1, p: 1, o: 0 }, { k: 'write', t: 1, p: 1, o: 1 }, { k: 'ckpt' }, { k: 'commit', t: 1 } ] },
  flushDemo: { name: 'Demo: commit without flush', crash: true, step: 10, ops: [
    { k: 'write', t: 1, p: 1 }, { k: 'write', t: 1, p: 2 }, { k: 'commit', t: 1 } ] },
  blank: { name: 'Blank log (build your own)', crash: false, step: 10, ops: [] }
};
