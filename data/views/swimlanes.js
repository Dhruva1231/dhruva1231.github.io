import { el, canvas, css, font, ramp, tip, head, table, num, hour, dow, S, M, set, pick, zoom, pan } from '../app.js';

const d3 = window.d3, open = new Set(), BINS = [1, 3, 6, 12, 24, 168], AXIS = 26;
let box, cv, msg, refresh, rows = [], G = 0, W = 0, bin = 24, range;

function plan() {
  const list = [], one = S.what?.type === 'source' ? M.byId.get(S.what.id) : null, only = one ? one.category : S.what?.id;
  for (const c of M.categories) {
    if (only && c.id !== only) continue;
    const subs = c.sources.filter(s => s.timed && M.has(s.id, S.who) && (!one || s === one));
    if (!subs.length) continue;
    const wide = one || S.what || S.who || open.has(c.id);
    list.push({ c, what: { type: 'category', id: c.id }, name: `${c.id}. ${c.name}`, h: 30, open: !!wide });
    if (wide) for (const s of subs) list.push({ s, what: { type: 'source', id: s.id }, name: s.title, h: 22 });
  }
  return list;
}
const span = () => S.range || [0, M.days];
const xOf = d => G + (d - range[0]) / (range[1] - range[0]) * (W - G), dayAt = x => range[0] + (x - G) / (W - G) * (range[1] - range[0]);
const biggest = new Map();
function peak(r) {   // the busiest cell of the whole year, so shading doesn't jump while panning
  const k = `${r.what.id}|${S.who}|${bin}`;
  if (!biggest.has(k)) { const h = M.hours(r.what, S.who), v = []; for (let i = 0; i < M.days * 24; i += bin) { const n = M.sum(h, i, i + bin); if (n) v.push(n); } v.sort(d3.ascending); biggest.set(k, d3.quantileSorted(v, .99) || 1); }
  return biggest.get(k);
}
function draw() {
  W = box.clientWidth; if (!W) return;
  range = span(); G = W < 560 ? 122 : 216;
  const px = (W - G) / ((range[1] - range[0]) * 24); bin = BINS.find(b => b * px >= 2) || 168;
  rows = plan();
  const none = !rows.length, s = S.what?.type === 'source' ? M.byId.get(S.what.id) : null, who = S.who && M.person.get(S.who).name;
  msg.hidden = !none;
  if (none) msg.replaceChildren(`${M.label(S.what)} has ${who && (!s || s.timed) ? `no activity with ${who}` : 'no timestamps'}, so it has no lane. `, el('button', { textContent: 'Clear the selection', onclick: () => set({ what: null, who: null }) }));
  let y = AXIS; for (const r of rows) { r.y = y; y += r.h + (r.s ? 2 : 4); }
  const H = none ? 0 : y + 4; box.style.height = H + 'px';
  const x = canvas(cv, W, H), color = ramp(), zero = css('--hair'), soft = css('--soft'), lineC = css('--line');
  x.clearRect(0, 0, W, H);
  const t = d3.scaleTime([M.date(range[0]), M.date(range[1])], [G, W]), len = range[1] - range[0], ticks = t.ticks(Math.max(2, Math.floor((W - G) / (len > 2 ? 70 : 56)))), fmt = d => len > 2 && d.getHours() ? '' : len > 120 ? d3.timeFormat(d.getMonth() ? '%b' : '%Y')(d) : len > 2 ? d3.timeFormat('%b %-d')(d) : hour(d.getHours()); let free = 0;
  x.font = font(14); x.fillStyle = soft; x.textBaseline = 'middle';
  for (const d of ticks) { const p = t(d), text = fmt(d); if (!text) continue; x.strokeStyle = lineC; x.beginPath(); x.moveTo(p + .5, AXIS - 6); x.lineTo(p + .5, H); x.stroke(); const w = x.measureText(text).width; if (p > free && p + w + 4 < W) { x.fillText(text, p + 3, AXIS - 14); free = p + w + 8; } }
  const h0 = Math.floor(range[0] * 24 / bin) * bin;
  for (const r of rows) {
    const hours = M.hours(r.what, S.who), top = peak(r);
    x.fillStyle = zero; x.fillRect(G, r.y, W - G, r.h);
    for (let h = h0; h < range[1] * 24; h += bin) {
      const n = M.sum(hours, h, h + bin); if (!n) continue;
      const a = Math.max(G, xOf(h / 24)), b = Math.min(W, xOf((h + bin) / 24)), gap = b - a > 5 ? 1 : 0;
      x.fillStyle = color(Math.sqrt(n / top)); x.fillRect(a, r.y, b - a - gap, r.h);
    }
  }
  for (const e of box.querySelectorAll('.lane')) e.remove();
  for (const r of rows) {
    const b = el('button', { className: 'lane' + (r.s ? ' sub' : '') + (S.what && S.what.id === r.what.id ? ' on' : ''), title: r.name, onclick: () => { if (r.s) pick('source', r.s.id); else if (S.what?.type === 'category' && S.what.id === r.c.id) set({ what: null }); else if (S.what || S.who) pick('category', r.c.id); else { open.has(r.c.id) ? open.delete(r.c.id) : open.add(r.c.id); draw(); } } }, r.s ? null : el('i', { className: 'tw', textContent: '›', style: 'font-style:normal' }), el('span', { textContent: r.name }));
    if (!r.s) b.setAttribute('aria-expanded', r.open);
    Object.assign(b.style, { top: r.y + 'px', height: r.h + 'px', width: G + 'px' }); box.append(b);
  }
}
function pointer() {
  const down = new Map(); let start = null;
  const at = ev => { const r = cv.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
  cv.addEventListener('pointerdown', ev => { down.set(ev.pointerId, at(ev)); cv.setPointerCapture(ev.pointerId); start = { range: span(), pts: [...down.values()].map(p => p.slice()), moved: start?.moved && down.size > 1 }; });
  cv.addEventListener('pointermove', ev => {
    const p = at(ev);
    if (!down.has(ev.pointerId)) {
      const r = rows.find(r => p[1] >= r.y && p[1] < r.y + r.h);
      if (!r || p[0] < G) return tip.hide();
      const h = Math.floor(dayAt(p[0]) * 24 / bin) * bin, d = M.date(Math.floor(h / 24)), n = M.sum(M.hours(r.what, S.who), h, h + bin);
      const when = bin === 168 ? `Week of ${dow(d)}` : bin === 24 ? dow(d) : `${dow(d)}, ${hour(h % 24)}${bin > 1 ? ` to ${hour((h + bin) % 24)}` : ''}`;
      return tip.show(ev, `${num(n)} event${n === 1 ? '' : 's'}`, r.name, when, M.sample ? 'Sample data' : '');
    }
    down.set(ev.pointerId, p); tip.hide();
    const len = start.range[1] - start.range[0], per = (W - G) / len;
    if (start.pts.length > 1 && down.size > 1) {
      const gap = a => Math.max(20, Math.abs(a[0][0] - a[1][0])); start.moved = true;
      zoom(Math.max(1, Math.min(M.days, Math.round(len * gap(start.pts) / gap([...down.values()])))), start.range[0] + ((start.pts[0][0] + start.pts[1][0]) / 2 - G) / per);
    } else {
      const dx = p[0] - start.pts[0][0];
      if (Math.abs(dx) > 5) { start.moved = true; cv.classList.add('drag'); }
      if (start.moved && len < M.days) { const a = Math.max(0, Math.min(M.days - len, Math.round(start.range[0] - dx / per))); set({ range: [a, a + len] }); }
    }
  });
  const up = ev => {
    const p = down.get(ev.pointerId); down.delete(ev.pointerId); cv.classList.remove('drag');
    if (ev.type === 'pointerup' && p && !start.moved && p[0] > G && p[1] > AXIS) { const len = range[1] - range[0], next = [30, 7, 1].find(n => n < len); if (next) { tip.hide(); zoom(next, Math.floor(dayAt(p[0])) + .5); } }
    if (!down.size) start = null;
  };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); cv.addEventListener('pointerleave', tip.hide);
  cv.addEventListener('wheel', ev => {
    const len = range[1] - range[0];
    if (ev.ctrlKey || ev.metaKey) { ev.preventDefault(); const f = ev.deltaY > 0 ? 1.25 : .8, next = Math.max(1, f > 1 ? Math.ceil(len * f) : Math.floor(len * f)); zoom(Math.min(M.days, next), dayAt(at(ev)[0])); }
    else if (Math.abs(ev.deltaX) > Math.abs(ev.deltaY) && S.range) { ev.preventDefault(); const d = ev.deltaX * len / (W - G); pan(d > 0 ? Math.ceil(d) : Math.floor(d)); }
  }, { passive: false });
}
export default {
  title: 'Swimlanes',
  mount(root) {
    head(root, 3, 'Swimlanes', 'When each category is busy. Click a category to open its sources. Click the chart to zoom in from a year to a month, a week and a day, then drag sideways to move. Only sources with timestamps are here.');
    root.append(el('div', { className: 'legend' }, el('span', {}, 'Quiet', el('span', { className: 'ramp' }), 'that lane at its busiest')), msg = el('p', { className: 'empty', hidden: true }), box = el('div', { className: 'lanes' }));
    cv = el('canvas', { ariaLabel: 'Activity over time, one lane per category. The same numbers are in the table below.' }); cv.setAttribute('role', 'img'); box.append(cv);
    pointer();
    refresh = table(root, ['Lane', '#Events', 'Busiest day'], () => rows.map(r => { const h = M.hours(r.what, S.who), [a, b] = span(), best = d3.greatest(d3.range(a, b), d => M.sum(h, d * 24, d * 24 + 24)); return [r.name, M.sum(h, a * 24, b * 24), dow(M.date(best))]; }));
  },
  render() { this.stale = false; draw(); refresh(); },
};
