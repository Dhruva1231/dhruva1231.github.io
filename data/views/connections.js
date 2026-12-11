import { el, glyph, tip, head, figStamp, table, statusLegend, S, M, set, pick } from '../app.js';
import { KIND, STATUS } from '../model.js';

const d3 = window.d3, kinds = new Set(Object.keys(KIND)), ORDER = Object.keys(STATUS);
let box, svg, list, refresh, hover = null, drawn = '';
let nodes, edges, cats, compact, R;

function layout(focus) {
  const gap = 1.5, n = c => c.sources.length, others = d3.sum(M.categories, c => c.id === focus ? 0 : n(c)) + gap * M.categories.length;
  const f = focus ? Math.max(1, (compact ? .5 : .34) / (compact ? .5 : .66) * others / n(M.cat.get(focus))) : 1;
  const sum = d3.sum(M.categories, c => n(c) * (c.id === focus ? f : 1)) + gap * M.categories.length, k = 2 * Math.PI / sum;
  let a = 0;
  nodes = new Map(); cats = [];
  for (const c of M.categories) {
    const w = (c.id === focus ? f : 1) * k, a0 = a;
    for (const s of d3.sort(c.sources, s => ORDER.indexOf(s.status), s => -s.near.length)) { nodes.set(s.id, { s, a: a + w / 2, w, big: c.id === focus }); a += w; }
    cats.push({ c, a0, a1: a, mid: (a0 + a) / 2 }); a += gap * k;
  }
}
const xy = (a, r) => [Math.sin(a) * r, -Math.cos(a) * r];
function draw() {
  const W = box.clientWidth; if (!W) return;
  compact = W < 620;
  const focus = S.what?.type === 'category' ? S.what.id : S.what ? M.byId.get(S.what.id).category : null;
  layout(focus);
  R = compact ? W / 2 - 30 : Math.min(W / 2 - 214, 330);
  const pad = compact ? 30 : 172, H = 2 * (R + pad);
  svg.attr('viewBox', [-W / 2, -H / 2, W, H]).attr('height', H).html('');
  edges = M.links.filter(l => kinds.has(l.kind)).map(l => ({ ...l, na: nodes.get(l.a.id), nb: nodes.get(l.b.id) }));
  svg.append('g').selectAll('path').data(edges).join('path').attr('class', l => 'edge' + (l.unsure ? ' unsure' : '')).attr('d', l => {
    // a curve that bows toward the middle, further in the further apart its ends are
    const a = l.na.a, gap = (l.nb.a - a + 3 * Math.PI) % (2 * Math.PI) - Math.PI, r = R - 6;
    return `M${xy(a, r)}Q${xy(a + gap / 2, Math.max(0, r - 14 - Math.abs(gap) * R * .5))} ${xy(l.nb.a, r)}`;
  });
  const arc = d3.arc().innerRadius(R + 8).outerRadius(R + 28);
  svg.append('g').selectAll('path').data(cats).join('path').attr('class', d => 'band' + (d.c.id === focus ? ' on' : '')).attr('d', d => arc({ startAngle: d.a0, endAngle: d.a1 })).on('click', (ev, d) => pick('category', d.c.id)).append('title').text(d => d.c.name);
  svg.append('g').selectAll('text').data(cats).join('text').attr('class', 'num').attr('transform', d => `translate(${xy(d.mid, R + 18)})`).attr('dy', '.35em').text(d => d.c.id);
  const g = svg.append('g').selectAll('g').data([...nodes.values()]).join('g').attr('class', d => `node ${d.s.status}`).attr('transform', d => `rotate(${d.a * 180 / Math.PI - 90})translate(${R},0)`);
  g.append('use').attr('href', d => `#g-${d.s.status}`).each(function (d) { const r = Math.min(compact ? 4 : 5, Math.max(1.7, d.w * R * .42)); d3.select(this).attr('x', -r).attr('y', -r).attr('width', 2 * r).attr('height', 2 * r); });
  if (!compact) {
    g.append('text').attr('dy', '.34em').attr('transform', d => d.a < Math.PI ? 'translate(34,0)' : 'rotate(180)translate(-34,0)').attr('text-anchor', d => d.a < Math.PI ? 'start' : 'end').text(d => { const name = d.s.members ? d.s.name : d.s.title; return name.length > 24 ? name.slice(0, 23).trim() + '…' : name; });
    svg.append('g').selectAll('text').data(cats).join('text').attr('class', 'cat').attr('transform', d => `translate(${xy(d.mid, R + 38)})`).attr('dy', d => `${.35 - .35 * Math.cos(d.mid)}em`)
      .attr('text-anchor', d => Math.abs(Math.sin(d.mid)) < .16 ? 'middle' : Math.sin(d.mid) > 0 ? 'start' : 'end').text(d => d.c.name).on('click', (ev, d) => pick('category', d.c.id));
    const kept = [];   // drop a name that would touch another one. Its number still shows.
    svg.selectAll('.cat').each(function () { const b = this.getBoundingClientRect(); if (kept.some(k => b.left < k.right + 6 && k.left < b.right + 6 && b.top < k.bottom && k.top < b.bottom)) this.style.display = 'none'; else kept.push(b); });
  }
  const hit = d3.arc().innerRadius(R - (compact ? 60 : 46)).outerRadius(R + 8);
  svg.append('g').selectAll('path').data([...nodes.values()]).join('path').attr('class', 'hit').attr('d', d => hit({ startAngle: d.a - d.w / 2, endAngle: d.a + d.w / 2 }))
    .on('pointerenter', (ev, d) => { if (ev.pointerType === 'mouse') { hover = d.s.id; light(); } })
    .on('pointermove', (ev, d) => ev.pointerType === 'mouse' && tip.show(ev, d.s.title, ...(d.s.near.length ? d.s.near.slice(0, 7).map(l => `${l.to.title}. ${l.why || KIND[l.kind]}`) : ['No links yet']), d.s.near.length > 7 ? `and ${d.s.near.length - 7} more` : ''))
    .on('pointerleave', () => { hover = null; tip.hide(); light(); })
    .on('click', (ev, d) => { hover = null; tip.hide(); pick('source', d.s.id); });
}
function light() {
  const src = hover || (S.what?.type === 'source' ? S.what.id : null), cat = !hover && S.what?.type === 'category' ? S.what.id : null, on = new Set();
  const sel = !hover && (S.who || S.range);
  const keep = l => src ? l.a.id === src || l.b.id === src : cat ? l.a.category === cat || l.b.category === cat : sel ? M.match(l.a, S) && M.match(l.b, S) : false;
  svg.selectAll('.edge').classed('on', l => { const k = keep(l); if (k) on.add(l.a.id).add(l.b.id); return k; });
  if (src) on.add(src);
  for (const s of M.sources) if ((cat && s.category === cat) || (sel && M.match(s, S))) on.add(s.id);
  const lit = !!(src || cat || sel);
  svg.classed('lit', lit);
  // names go on as many lit nodes as fit without touching
  const show = new Set(); let last = -9;
  if (!compact && lit) {
    const want = [...nodes.values()].filter(d => on.has(d.s.id) && (src || !cat || d.s.category === cat)), me = nodes.get(src);
    for (const d of want) { if (d !== me && ((d.a - last) * (R + 34) < 13 || (me && Math.abs(d.a - me.a) * (R + 34) < 13))) continue; show.add(d.s.id); last = d.a; }
    if (src) show.add(src);
  }
  svg.selectAll('.node').classed('off', d => lit && !on.has(d.s.id)).classed('show', d => show.has(d.s.id)).classed('me', d => d.s.id === src);
  const taken = [...nodes.values()].filter(d => show.has(d.s.id)).map(d => d.a);
  svg.selectAll('.cat').classed('hide', d => taken.some(a => Math.abs(a - d.mid) < .3));
}
export default {
  title: 'Connections',
  mount(root) {
    head(root, 2, 'Connections', 'Every source sits on the ring, grouped by category. A line is a link. Point at a source to see what it touches and why, or pick a numbered category to spread it out. Dashed links are unconfirmed.', false);
    figStamp(root, M.real.length ? null : 'sample');
    root.append(statusLegend(), el('div', { className: 'checks' }, ...Object.entries(KIND).map(([k, name]) => el('label', {}, el('input', { type: 'checkbox', checked: true, onchange: e => { e.target.checked ? kinds.add(k) : kinds.delete(k); drawn = ''; this.render(); } }), name))));
    box = el('div'); list = el('div', { className: 'cat-list' }); root.append(box, list);
    svg = d3.select(box).append('svg').attr('class', 'net').attr('role', 'img').attr('aria-label', 'Graph of links between sources. The same links are in the table below.');
    list.append(...M.categories.map(c => { const b = el('button', { textContent: `${c.id}. ${c.name}`, onclick: () => pick('category', c.id) }); b.cat = c.id; return b; }));
    refresh = table(root, ['Source', 'Linked to', 'How', 'Why', 'Confirmed'], () => M.links.filter(l => kinds.has(l.kind) && (!(S.what || S.who || S.range) || M.match(l.a, S) || M.match(l.b, S))).map(l => [l.a.title, l.b.title, KIND[l.kind], l.why || 'Hidden on the public page', l.unsure ? 'No' : 'Yes']));
  },
  render() {
    const key = `${box.clientWidth}|${JSON.stringify(S.what)}`;
    if (this.stale || key !== drawn) { this.stale = false; drawn = key; hover = null; draw(); }
    for (const b of list.children) b.setAttribute('aria-pressed', S.what?.type === 'category' && S.what.id === b.cat);
    light(); refresh();
  },
};
