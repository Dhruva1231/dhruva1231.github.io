// Loads the three data files and answers every question the views ask. Nothing here knows about the page.
export const STATUS = {
  ingested: ['Ingested', 'Northstar already reads it'], cataloged: ['Cataloged', 'an account noted, nothing worth importing'], available: ['Available', 'not ingested yet'], stalled: ['Stalled', 'stopped, needs a fix'],
  excluded: ['Excluded', 'left out on purpose'], unknown: ['Unknown', 'never checked'],
};
export const SHAPE = { stream: 'Stream of timed events', located: 'Events with a location', documents: 'Files, notes and records', account: 'Account with little activity' };
export const KIND = { people: 'Same people', account: 'Same account', feeds: 'One feeds the other', topic: 'Same topic' };

const get = f => fetch(f).then(r => { if (!r.ok) throw Error(`${f} did not load (${r.status})`); return r.json(); });

export async function loadModel() {
  const [src, act, ppl] = await Promise.all(['sources.json', 'activity.json', 'people.json'].map(get));
  const M = { sources: src.sources, categories: src.categories, people: ppl.people, channels: ppl.channels, days: act.days, sample: !!(src.sample || act.sample || ppl.sample) };
  const N = M.days * 24, add = (flat, out) => { for (let i = 0, h = 0; i < flat.length; i += 2) { h += flat[i]; if (h < N) out[h] += flat[i + 1]; } };
  M.byId = new Map(M.sources.map(s => [s.id, s]));
  M.cat = new Map(M.categories.map(c => [c.id, c]));
  M.person = new Map(M.people.map(p => [p.id, p]));
  for (const s of M.sources) { s.title = s.members ? `${s.name} (${s.members} source${s.members > 1 ? 's' : ''})` : s.name; s.near = []; s.timed = !!act.series[s.id]; s.real = s.data === 'real'; }
  for (const c of M.categories) { c.sources = M.sources.filter(s => s.category === c.id); c.timed = c.sources.some(s => s.timed); }
  M.links = [];
  for (const a of M.sources) for (const l of a.links) {
    const b = M.byId.get(l.id); if (!b) continue;
    M.links.push({ a, b, ...l });
    a.near.push({ ...l, to: b }); b.near.push({ ...l, to: a });
  }
  M.real = M.sources.filter(s => s.real);
  M.peopleReal = !ppl.sample;

  // time. Days are whole local days counted from the start date, so daylight saving can't shift them.
  const [y, m, d] = act.start.split('-').map(Number);
  M.date = day => new Date(y, m - 1, d + day);
  M.dayOf = t => Math.round((Date.UTC(t.getFullYear(), t.getMonth(), t.getDate()) - Date.UTC(y, m - 1, d)) / 864e5);

  // people may come as monthly totals instead of hours. Then the views that need hours say so instead of guessing.
  M.coarse = ppl.resolution === 'month';
  const months = [];
  if (M.coarse) {
    const [py, pm] = ppl.start.split('-').map(Number);
    for (let i = 0; ; i++) { const a = M.dayOf(new Date(py, pm - 1 + i, 1)); if (a >= M.days) break; months.push([a, M.dayOf(new Date(py, pm + i, 1))]); }
  }

  // which sources a selection covers, and whether their data is real or sample. what: {type:'source'|'category', id} or null
  const inSel = (s, what) => !what || (what.type === 'source' ? s.id === what.id : s.category === what.id);
  M.has = (sid, who) => who ? !!M.person.get(who).series[sid] : !!act.series[sid];
  M.timedIn = (what, who) => M.sources.filter(s => s.timed && inSel(s, what) && M.has(s.id, who));
  M.kind = (what, who) => { const t = M.timedIn(what, who); if (!t.length) return null; const r = t.filter(s => s.real).length; return r === t.length ? 'real' : r ? 'mixed' : 'sample'; };

  // hours for a selection, one Float32Array over the whole range. A category is summed straight from the packed lists,
  // so a long history doesn't keep a big array for every source in memory.
  const cache = new Map(), sums = new WeakMap(), empty = new Float32Array(N);
  M.hours = (what, who) => {
    if (who && M.coarse) return empty;   // a person has months, not hours
    const k = `${what ? what.type + what.id : '*'}|${who || ''}`;
    if (!cache.has(k)) {
      const list = M.timedIn(what, who);
      if (!list.length) cache.set(k, empty);
      else { const out = new Float32Array(N); for (const s of list) add(who ? M.person.get(who).series[s.id] : act.series[s.id], out); cache.set(k, out); }
    }
    return cache.get(k);
  };
  M.sum = (hours, h0, h1) => {
    let p = sums.get(hours);
    if (!p) { p = new Float64Array(N + 1); for (let i = 0; i < N; i++) p[i + 1] = p[i] + hours[i]; sums.set(hours, p); }
    return p[Math.min(N, Math.max(0, h1))] - p[Math.min(N, Math.max(0, h0))];
  };
  // a person's months for a selection, as [first day, day after the last, count]
  const mcache = new Map();
  M.monthly = (what, who) => {
    const k = `${what ? what.type + what.id : '*'}|${who}`;
    if (!mcache.has(k)) {
      const v = new Float64Array(months.length), p = M.person.get(who);
      for (const s of M.timedIn(what, who)) { const flat = p.series[s.id]; for (let i = 0, j = 0; i < flat.length; i += 2) { j += flat[i]; if (j < v.length) v[j] += flat[i + 1]; } }
      mcache.set(k, months.map(([a, b], i) => [a, b, v[i]]));
    }
    return mcache.get(k);
  };
  M.total = (what, who, range) => {
    const [a, b] = range || [0, M.days];
    if (who && M.coarse) { let n = 0; for (const [s, e, v] of M.monthly(what, who)) if (s < b && e > a) n += v; return n; }   // whole months that touch the range
    return M.sum(M.hours(what, who), a * 24, b * 24);
  };

  // is this source part of the current selection?
  M.match = (s, S) => inSel(s, S.what) && (!S.who || M.has(s.id, S.who)) && (!S.range || M.alive(s, S.range));
  M.alive = (s, range) => {
    if (s.timed) return M.total({ type: 'source', id: s.id }, null, range) > 0;
    if (!s.range) return false;
    const at = (t, end) => { const [yy, mm, dd] = t.split('-').map(Number); return M.dayOf(dd ? new Date(yy, mm - 1, dd + (end ? 1 : 0)) : new Date(yy, mm - 1 + (end ? 1 : 0), 1)); };
    return at(s.range[0]) < range[1] && at(s.range[1], true) > range[0];
  };
  M.label = what => !what ? 'All activity' : what.type === 'source' ? M.byId.get(what.id).title : M.cat.get(what.id).name;
  return M;
}
