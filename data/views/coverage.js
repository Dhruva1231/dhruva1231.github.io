import { el, glyph, dmark, figStamp, count, css, font, tip, head, table, statusLegend, S, M, pick } from '../app.js';
import { STATUS } from '../model.js';

const d3 = window.d3, size = s => 4.5 + Math.pow(s.count || 1, .28);   // compressed, so a source with one record still shows
const ctx = document.createElement('canvas').getContext('2d');
let map, refresh, width = 0;
const WIDE = 1.75, AREA = 660;   // tile shape, and pixels per unit of size

// wrap a name into a box, or say it doesn't fit. Long CamelCase names may break between their words.
const breaks = name => name.replace(/([a-z]{2})([A-Z])/g, '$1\u200b$2');
function fit(name, w, h) {
  for (const px of [16, 14, 13, 12]) {
    ctx.font = font(px, 500);
    const lh = Math.round(px * 1.15), lines = []; let line = '';
    for (const part of breaks(name).split(/(?=[ \u200b])/)) { const next = line + part; if (ctx.measureText(next.trim()).width <= w) line = next; else { if (line.trim()) lines.push(line.trim()); line = part.trim(); } }
    lines.push(line);
    if (lines.length * lh <= h && lines.every(l => ctx.measureText(l).width <= w)) return { px, lh, lines: lines.length };
  }
}
function block(c, x, y, w, h) {
  const box = el('div', { className: 'cat-block' }); Object.assign(box.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' });
  const root = d3.hierarchy({ children: c.sources }).sum(s => s.name ? size(s) : 0).sort((a, b) => b.value - a.value);
  d3.treemap().size([w / WIDE, h]).paddingTop(28).tile(d3.treemapSquarify.ratio(1.1))(root);   // drawn narrow, then stretched, so tiles come out wide
  box.append(el('button', { className: 'cat-head', textContent: `${c.id}. ${c.name}`, title: c.name, onclick: () => pick('category', c.id) }));
  for (const n of root.leaves()) {
    const s = n.data, left = n.x0 * WIDE, tw = (n.x1 - n.x0) * WIDE - 2, th = n.y1 - n.y0 - 2, edge = s.status === 'unknown' ? 2 : 0, rm = s.real ? 12 : 0, name = s.members ? s.name : s.title, low = fit(name, tw - 12 - edge - rm, th - 22 - edge), f = low || fit(name, tw - 26 - edge - rm, th - 10 - edge);   // status mark below the name, or beside it; rm leaves room for the real-data mark
    const b = el('button', { className: `tile st-${s.status}`, onclick: () => { tip.hide(); pick('source', s.id); }, ariaLabel: `${s.title}, ${STATUS[s.status][0]}, ${count(s)} ${s.unit || ''}` }, glyph(s.status));
    Object.assign(b.style, { left: left + 'px', top: n.y0 + 'px', width: tw + 'px', height: th + 'px', border: s.status === 'unknown' ? '' : 'none' });
    if (f) {
      const t = el('span', { className: 't-name', textContent: breaks(name) }); t.style.font = font(f.px, 500); t.style.lineHeight = f.lh + 'px'; b.prepend(t);
      ctx.font = font(13);
      const text = s.members ? `${s.members} source${s.members > 1 ? 's' : ''}` : s.count == null ? '' : count(s);
      if (!low) b.classList.add('side');
      if (low && text && th - f.lines * f.lh > (s.members ? 34 : 44) && ctx.measureText(text).width < tw - 12) { const n2 = el('span', { className: 't-count', textContent: text }); n2.style.font = font(13); n2.style.lineHeight = '17px'; t.after(n2); }
    }
    if (s.real) b.append(dmark('real'));
    b.addEventListener('pointermove', ev => ev.pointerType === 'mouse' && tip.show(ev, s.title, STATUS[s.status][0], s.count == null ? 'No data' : `${count(s)} ${s.unit}${s.countReal ? '' : ', estimated'}`, s.real ? 'Real data from Northstar' : ''));
    b.addEventListener('pointerleave', tip.hide);
    b.source = s; box.append(b);
  }
  return box;
}
function layout() {
  const W = map.clientWidth; if (!W) return; width = W;
  const total = c => d3.sum(c.sources, size), out = [];
  if (W < 640) {
    let y = 0;
    for (const c of M.categories) { const h = Math.round(28 + Math.max(96, total(c) * AREA * .78 / W)); out.push(block(c, 0, y, W, h)); y += h + 18; }
    map.style.height = y + 'px';
  } else {
    const all = d3.sum(M.categories, c => total(c) + 34), H = Math.round(Math.max(820, all * AREA / W));
    const root = d3.hierarchy({ children: M.categories }).sum(c => c.sources ? total(c) + 34 : 0).sort((a, b) => b.value - a.value);
    d3.treemap().size([W, H]).paddingInner(14).tile(d3.treemapSquarify.ratio(1.1))(root);
    for (const n of root.leaves()) out.push(block(n.data, n.x0, n.y0, n.x1 - n.x0, n.y1 - n.y0));
    map.style.height = H + 'px';
  }
  map.replaceChildren(...out);
}
export default {
  title: 'Coverage',
  mount(root) {
    head(root, 1, 'Coverage map', 'One tile per source. A bigger tile holds more records, on a compressed scale so small ones stay visible. A ~ marks a count that is estimated.');
    root.append(statusLegend());
    if (M.real.length) root.append(el('div', { className: 'legend' }, el('span', {}, dmark('real'), `Real data from Northstar, ${M.real.length} sources. Every other count is an estimate, marked with a ~.`)));
    figStamp(root, M.real.length ? null : 'sample');
    root.append(map = el('div', { className: 'map' }));
    refresh = table(root, ['Category', 'Source', 'Status', '#Records', 'Count is', 'Activity is'], () => M.sources.filter(s => M.match(s, S)).map(s => [`${s.category}. ${M.cat.get(s.category).name}`, s.title, STATUS[s.status][0], s.count ?? '', s.count == null ? '' : s.countReal ? 'real' : 'estimated', s.real ? 'real' : s.timed ? 'sample' : '']));
  },
  render() {
    if (this.stale || width !== map.clientWidth) { this.stale = false; layout(); }
    const near = S.what?.type === 'source' ? new Set(M.byId.get(S.what.id).near.map(l => l.to.id)) : null, any = S.what || S.who || S.range;
    for (const b of map.querySelectorAll('.tile')) {
      const s = b.source, hit = M.match(s, S);
      b.classList.toggle('half', !!any && !hit && !!near?.has(s.id)); b.classList.toggle('dim', !!any && !hit && !near?.has(s.id));
      b.setAttribute('aria-pressed', S.what?.type === 'source' && S.what.id === s.id);
    }
    refresh();
  },
};
