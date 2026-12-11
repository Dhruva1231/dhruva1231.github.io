// Loads the three data files and answers every question the views ask. Nothing here knows about the page.
export const STATUS = {
  ingested: ['Ingested', 'Northstar already reads it'], available: ['Available', 'not ingested yet'], stalled: ['Stalled', 'stopped, needs a fix'],
  excluded: ['Excluded', 'left out on purpose'], unknown: ['Unknown', 'never checked'],
};
export const SHAPE = { stream: 'Stream of timed events', located: 'Events with a location', documents: 'Files, notes and records', account: 'Account with little activity' };
export const KIND = { people: 'Same people', account: 'Same account', feeds: 'One feeds the other', topic: 'Same topic' };

const get = f => fetch(f).then(r => { if (!r.ok) throw Error(`${f} did not load (${r.status})`); return r.json(); });

export async function loadModel() {
  const [src, act, ppl] = await Promise.all(['sources.json', 'activity.json', 'people.json'].map(get));
  const M = { sources: src.sources, categories: src.categories, people: ppl.people, channels: ppl.channels, days: act.days, sample: !!(src.sample || act.sample || ppl.sample) };
  const N = M.days * 24, unpack = flat => { const out = new Float64Array(N); for (let i = 0, h = 0; i < flat.length; i += 2) { h += flat[i]; if (h < N) out[h] = flat[i + 1]; } return out; };
  M.byId = new Map(M.sources.map(s => [s.id, s]));
  M.cat = new Map(M.categories.map(c => [c.id, c]));
  M.person = new Map(M.people.map(p => [p.id, p]));
  for (const s of M.sources) { s.title = s.members ? `${s.name} (${s.members} source${s.members > 1 ? 's' : ''})` : s.name; s.near = []; s.timed = !!act.series[s.id]; }
  for (const c of M.categories) { c.sources = M.sources.filter(s => s.category === c.id); c.timed = c.sources.some(s => s.timed); }
  M.links = [];
  for (const a of M.sources) for (const l of a.links) {
    const b = M.byId.get(l.id); if (!b) continue;
    M.links.push({ a, b, ...l });
    a.near.push({ ...l, to: b }); b.near.push({ ...l, to: a });
  }

  // time. Days are whole local days counted from the start date, so daylight saving can't shift them.
  const [y, m, d] = act.start.split('-').map(Number);
  M.date = day => new Date(y, m - 1, d + day);
  M.dayOf = t => Math.round((Date.UTC(t.getFullYear(), t.getMonth(), t.getDate()) - Date.UTC(y, m - 1, d)) / 864e5);

  // hours for a selection: what is {type:'source'|'category', id} or null, who is a person id or null
  const cache = new Map(), sums = new WeakMap(), empty = new Float64Array(N);
  const one = (sid, who) => { const k = sid + '|' + (who || ''); if (!cache.has(k)) { const flat = who ? M.person.get(who)?.series[sid] : act.series[sid]; cache.set(k, flat ? unpack(flat) : empty); } return cache.get(k); };
  M.has = (sid, who) => who ? !!M.person.get(who).series[sid] : !!act.series[sid];
  M.hours = (what, who) => {
    if (what?.type === 'source') return one(what.id, who);
    const k = `${what ? what.id : '*'}||${who || ''}`;
    if (!cache.has(k)) {
      const out = new Float64Array(N);
      for (const s of M.sources) if ((!what || s.category === what.id) && M.has(s.id, who)) { const v = one(s.id, who); for (let i = 0; i < N; i++) out[i] += v[i]; }
      cache.set(k, out);
    }
    return cache.get(k);
  };
  M.sum = (hours, h0, h1) => {
    let p = sums.get(hours);
    if (!p) { p = new Float64Array(N + 1); for (let i = 0; i < N; i++) p[i + 1] = p[i] + hours[i]; sums.set(hours, p); }
    return p[Math.min(N, Math.max(0, h1))] - p[Math.min(N, Math.max(0, h0))];
  };
  M.total = (what, who, range) => M.sum(M.hours(what, who), (range ? range[0] : 0) * 24, (range ? range[1] : M.days) * 24);

  // is this source part of the current selection?
  M.match = (s, S) => (!S.what || (S.what.type === 'source' ? s.id === S.what.id : s.category === S.what.id)) && (!S.who || M.has(s.id, S.who)) && (!S.range || M.alive(s, S.range));
  M.alive = (s, range) => {
    if (s.timed) return M.total({ type: 'source', id: s.id }, null, range) > 0;
    if (!s.range) return false;
    const at = (t, end) => { const [yy, mm, dd] = t.split('-').map(Number); return M.dayOf(dd ? new Date(yy, mm - 1, dd + (end ? 1 : 0)) : new Date(yy, mm - 1 + (end ? 1 : 0), 1)); };
    return at(s.range[0]) < range[1] && at(s.range[1], true) > range[0];
  };
  M.label = what => !what ? 'All activity' : what.type === 'source' ? M.byId.get(what.id).title : M.cat.get(what.id).name;
  return M;
}
