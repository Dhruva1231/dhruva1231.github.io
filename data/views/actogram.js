import { el, canvas, css, font, ramp, tip, head, figStamp, table, num, hour, dow, day, S, M, set } from '../app.js';

const d3 = window.d3, TOP = 92, BARS = 52;
let box, cv, sel, msg, me, refresh, shift = 0, geo = null, drag = null;

const at = (d, h) => d * 24 + h + shift;
// one row per day, or per week or 30 days when the range is long, so all of history still fits
const rowDays = n => n <= 400 ? 1 : n <= 2900 ? 7 : 30;
function draw() {
  const W = box.clientWidth || box.parentElement.clientWidth; if (!W) return;
  const [a, b] = S.range || [0, M.days], k = rowDays(b - a), n = Math.ceil((b - a) / k), G = W < 560 ? 52 : 76;
  const rh = Math.max(n > 200 ? 2.6 : 3, Math.min(28, 960 / n)), cw = (W - G) / 24;
  geo = { a, b, k, n, G, rh, cw, W };
  const person = !!S.who && M.coarse, none = person || !M.total(S.what, S.who, S.range), s = S.what?.type === 'source' ? M.byId.get(S.what.id) : null;
  msg.hidden = !none; box.hidden = person;
  if (person) msg.replaceChildren(`People come as monthly totals, so there are no hours to show for ${M.person.get(S.who).name}. `, el('button', { textContent: 'Show everyone', onclick: () => set({ who: null }) }));
  else if (none) msg.replaceChildren(s && !s.timed ? `${s.title} has no timestamps. ` : 'Nothing happens in this selection. ', el('button', { textContent: 'Clear the selection', onclick: () => set({ what: null, who: null, range: null }) }));
  if (person) return;
  const hours = M.hours(S.what, S.who), H = Math.ceil(TOP + n * rh + 4), x = canvas(cv, W, H), color = ramp(), soft = css('--soft'), line = css('--line');
  const cell = (r, h) => { let v = 0; for (let d = a + r * k, e = Math.min(b, d + k); d < e; d++) v += hours[at(d, h)] || 0; return v; };
  const cells = d3.range(n).map(r => d3.range(24).map(h => cell(r, h))), top = d3.quantileSorted(cells.flat().filter(v => v > 0).sort(d3.ascending), .985) || 1;
  geo.cells = cells;
  x.clearRect(0, 0, W, H);
  // total for each hour of the day
  const byHour = d3.range(24).map(h => d3.sum(cells, r => r[h])), y = d3.scaleLinear([0, d3.max(byHour) || 1], [0, BARS]);
  x.fillStyle = css('--r1'); byHour.forEach((v, h) => x.fillRect(G + h * cw + 1, BARS + 6 - y(v), Math.max(1, cw - 2), y(v)));
  x.fillStyle = soft; x.font = font(14); x.textBaseline = 'middle'; x.textAlign = 'left';
  const step = W < 560 ? 6 : 3; for (let h = 0; h < 24; h += step) x.fillText(hour((h + shift) % 24), G + h * cw + 2, TOP - 20);
  x.fillStyle = css('--hair'); x.fillRect(G, TOP, W - G, n * rh);
  const gapX = cw > 14 ? 1 : 0, gapY = rh > 6 ? 1 : 0;
  for (let r = 0; r < n; r++) for (let h = 0; h < 24; h++) {
    const v = cells[r][h]; if (!v) continue;
    x.fillStyle = color(Math.sqrt(v / top)); x.fillRect(G + h * cw, TOP + r * rh, cw - gapX, Math.max(.6, rh - gapY));
  }
  // dates down the side: every day when there's room, else where a month starts (or a year, when a row is 30 days)
  x.fillStyle = soft;
  if (k === 1 && rh >= 16) for (let r = 0; r < n; r++) x.fillText(d3.timeFormat(G < 60 ? '%a %-d' : '%a %b %-d')(M.date(a + r)), 0, TOP + (r + .5) * rh);
  else {
    let lastY = -99, prev = null;
    for (let r = 0; r < n; r++) {
      const t = M.date(a + r * k), key = k === 30 ? t.getFullYear() : t.getMonth() + 12 * t.getFullYear(), weekly = k === 1 && n < 100 && t.getDay() === 1, first = prev !== null && key !== prev; prev = key;
      if (!first && !weekly && r) continue;
      const p = TOP + r * rh; if (first) { x.fillStyle = line; x.fillRect(G, p, W - G, 1); x.fillStyle = soft; }
      if (p - lastY < 18) continue; lastY = p;
      x.fillText(d3.timeFormat(k === 30 ? '%Y' : k === 7 ? (t.getMonth() ? '%b' : '%Y') : first && n > 99 ? '%b' : '%b %-d')(t), 0, p + 8);
    }
  }
}
const rowAt = ev => Math.floor((ev.clientY - cv.getBoundingClientRect().top - TOP) / geo.rh);
const rowText = r => { const d0 = geo.a + r * geo.k, d1 = Math.min(geo.b, d0 + geo.k) - 1; return geo.k === 1 ? dow(M.date(d0)) : `${day(M.date(d0))} to ${day(M.date(d1))}`; };
function pointer() {
  const mark = () => { const [p, q] = d3.extent([drag.from, drag.to]); sel.hidden = false; Object.assign(sel.style, { left: geo.G + 'px', right: 0, top: TOP + p * geo.rh + 'px', height: (q - p + 1) * geo.rh + 'px' }); };
  const clamp = r => Math.max(0, Math.min(geo.n - 1, r));
  cv.addEventListener('pointerdown', ev => { const r = rowAt(ev); if (r < 0 || r >= geo.n) return; drag = { from: r, to: r, mouse: ev.pointerType === 'mouse', x: ev.clientX, y: ev.clientY }; if (drag.mouse) { cv.setPointerCapture(ev.pointerId); mark(); } });
  cv.addEventListener('pointermove', ev => {
    if (drag?.mouse) { drag.to = clamp(rowAt(ev)); mark(); return tip.hide(); }
    if (ev.pointerType !== 'mouse') return;
    const r = rowAt(ev), h = Math.floor((ev.clientX - cv.getBoundingClientRect().left - geo.G) / geo.cw);
    if (r < 0 || r >= geo.n || h < 0 || h > 23) return tip.hide();
    const v = geo.cells[r][h], kind = M.kind(S.what, S.who);
    tip.show(ev, `${num(v)} event${v === 1 ? '' : 's'}`, `${rowText(r)}, ${hour((h + shift) % 24)}`, M.label(S.what), kind === 'sample' ? 'Sample data' : kind === 'mixed' ? 'Partly sample data' : '');
  });
  const end = ev => {
    if (!drag) return;
    const g = drag; drag = null; sel.hidden = true;
    if (ev.type !== 'pointerup' || (!g.mouse && Math.hypot(ev.clientX - g.x, ev.clientY - g.y) > 10)) return;
    const [p, q] = d3.extent([g.from, g.to]), { a, b, k, n } = geo, d0 = a + p * k, d1 = Math.min(b, a + (q + 1) * k);
    if (n > 1) set({ range: p === q && k === 1 && n > 60 ? [Math.max(0, d0 - 3), Math.min(M.days, d0 + 4)] : [d0, d1] });
  };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end); cv.addEventListener('pointerleave', tip.hide);
}
export default {
  title: 'Actogram',
  mount(root) {
    me = root;
    head(root, 4, 'Actogram', 'One row for each day and one column for each hour. Over long stretches a row adds up a week or 30 days. A stronger blue means more activity, and the bars on top add up each hour. Drag down the rows to zoom in.');
    const start = el('select', { ariaLabel: 'Each row starts at', onchange: e => { shift = +e.target.value; draw(); refresh(); } }, el('option', { value: 0, textContent: 'midnight' }), el('option', { value: 12, textContent: 'noon, to keep nights whole' }));
    start.style.cssText = 'font:inherit;color:inherit;background:var(--paper);border:1px solid var(--line);min-height:34px;padding:0 8px;max-width:100%';
    root.append(el('div', { className: 'legend' }, el('span', {}, 'Quiet', el('span', { className: 'ramp' }), 'busy'), el('label', {}, 'Rows start at', start)), msg = el('p', { className: 'empty', hidden: true }), box = el('div', { className: 'acto' }));
    cv = el('canvas', { ariaLabel: 'Activity by day and hour. Totals are in the table below.' }); cv.setAttribute('role', 'img'); sel = el('div', { className: 'band-sel', hidden: true }); box.append(cv, sel);
    pointer();
    refresh = table(root, ['Hour', '#Events'], () => { if (S.who && M.coarse) return []; const [a, b] = S.range || [0, M.days], h = M.hours(S.what, S.who); return d3.range(24).map(i => [hour(i), d3.sum(d3.range(a, b), d => h[d * 24 + i])]); });
  },
  render() { this.stale = false; figStamp(me, S.who && M.coarse ? null : M.kind(S.what, S.who)); draw(); refresh(); },
};
