import { loadModel, STATUS } from './model.js';
import { panel } from './panel.js';
import coverage from './views/coverage.js';
import connections from './views/connections.js';
import swimlanes from './views/swimlanes.js';
import actogram from './views/actogram.js';
import people from './views/people.js';

const $ = id => document.getElementById(id), d3 = window.d3;
const SVG = 'http://www.w3.org/2000/svg';

// ---- small helpers every view shares
export function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (v != null) k in e && k !== 'list' ? e[k] = v : e.setAttribute(k, v);
  e.append(...kids.filter(k => k != null));
  return e;
}
export function glyph(status) {
  const s = document.createElementNS(SVG, 'svg'), u = document.createElementNS(SVG, 'use');
  s.setAttribute('class', 'g'); s.setAttribute('aria-hidden', 'true'); u.setAttribute('href', `#g-${status}`); s.append(u);
  return s;
}
// real or sample. kind is 'real', 'sample', 'mixed' or null (nothing timed). Real data carries no label.
export const stamp = kind => kind === 'sample' || kind === 'mixed' ? el('span', { className: 'stamp', textContent: kind === 'mixed' ? 'Partly sample data' : 'Sample data' }) : null;
export const DATA = { real: 'Real data from Northstar', sample: 'Sample data, made up', mixed: 'Some real, some sample' };
export const dmark = kind => { const m = el('span', { className: `dm dm-${kind}`, title: DATA[kind] }); m.setAttribute('aria-hidden', 'true'); return m; };
export const kindOf = s => s.real ? 'real' : 'sample';
export const num = n => Math.round(n).toLocaleString('en-US');
export const count = s => s.count == null ? 'No data' : (s.countReal ? '' : '~') + num(s.count);
export const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const day = d3.timeFormat('%b %-d, %Y'), dow = d3.timeFormat('%a, %b %-d');
export const hour = h => `${h % 12 || 12} ${h % 24 < 12 ? 'AM' : 'PM'}`;
export const ramp = () => { const i = d3.piecewise(d3.interpolateLab, ['--r0', '--r1', '--r2'].map(css)); return t => i(Math.max(0, Math.min(1, t))); };
export function canvas(c, w, h) {
  const k = window.devicePixelRatio || 1; c.width = Math.round(w * k); c.height = Math.round(h * k); c.style.width = w + 'px'; c.style.height = h + 'px';
  const x = c.getContext('2d'); x.scale(k, k); return x;
}
export const font = (size, weight = 400) => `${weight} ${size}px "STIX Two Text","Times New Roman",serif`;
export const tip = {
  show(ev, title, ...lines) {
    const t = $('tip'); t.replaceChildren(el('b', { textContent: title }), ...lines.filter(Boolean).map(l => el('span', { textContent: l }))); t.hidden = false;
    const b = t.getBoundingClientRect(), x = ev.clientX + 14, y = ev.clientY + 16;
    t.style.left = Math.max(8, x + b.width > innerWidth - 8 ? ev.clientX - b.width - 14 : x) + 'px';
    t.style.top = Math.max(8, y + b.height > innerHeight - 8 ? ev.clientY - b.height - 12 : y) + 'px';
  },
  hide() { $('tip').hidden = true; },
};
export function head(root, n, title, hint) {
  root.append(el('div', { className: 'fig-head' }, el('span', { className: 'label', textContent: `FIG. ${n}` }), el('h2', { textContent: title }), el('span', { className: 'fig-stamp' })), el('p', { className: 'hint', textContent: hint }));
}
export const figStamp = (root, kind) => root.querySelector('.fig-stamp').replaceChildren(...[stamp(kind)].filter(Boolean));
export function table(root, cols, rows) {   // the accessible twin of each figure, built only when opened
  const box = el('div'), d = el('details', { className: 'table' }, el('summary', { textContent: 'View as a table' }), box);
  const fill = () => box.replaceChildren(el('table', {}, el('thead', {}, el('tr', {}, ...cols.map(c => el('th', { textContent: c.replace('#', ''), className: c[0] === '#' ? 'n' : '' })))),
    el('tbody', {}, ...rows().map(r => el('tr', {}, ...r.map((v, i) => el('td', { textContent: typeof v === 'number' ? num(v) : v, className: cols[i][0] === '#' ? 'n' : '' })))))));
  d.addEventListener('toggle', () => d.open && fill());
  root.append(d);
  return () => d.open && fill();
}
export const statusLegend = () => el('div', { className: 'legend' }, ...Object.entries(STATUS).map(([k, [name, why]]) => el('span', {}, el('span', { className: `sw st-${k}` }, glyph(k)), el('span', {}, name, el('span', { className: 'why', textContent: `, ${why}` })))));

// ---- the one shared selection
export const S = { view: 'coverage', what: null, who: null, range: null };
export let M;
const VIEWS = { coverage, connections, swimlanes, actogram, people };
let queued = false;
export function set(patch) {
  Object.assign(S, patch);
  if (S.range && S.range[0] <= 0 && S.range[1] >= M.days) S.range = null;
  if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; render(); }); }
}
export const pick = (type, id) => set({ what: S.what?.type === type && S.what.id === id ? null : { type, id } });
export const pickPerson = id => set({ who: S.who === id ? null : id });
export function rangeText(r = S.range) { if (!r) return `${day(M.date(0))} to ${day(M.date(M.days - 1))}`; return r[1] - r[0] === 1 ? day(M.date(r[0])) : `${day(M.date(r[0]))} to ${day(M.date(r[1] - 1))}`; }
export function zoom(len, center) {
  if (len >= M.days) return set({ range: null });
  const [a, b] = S.range || [0, M.days], c = center ?? (S.range ? (a + b) / 2 : M.days);
  const start = Math.max(0, Math.min(M.days - len, Math.round(c - len / 2)));
  set({ range: [start, start + len] });
}
export function pan(days) { if (!S.range) return; const len = S.range[1] - S.range[0], a = Math.max(0, Math.min(M.days - len, S.range[0] + days)); set({ range: [a, a + len] }); }

// ---- tabs, chips and the time strip
const tabs = {};
function buildTabs() {
  for (const [id, v] of Object.entries(VIEWS)) {
    v.root = el('section', { id: `v-${id}`, role: 'tabpanel', hidden: true, 'aria-labelledby': `t-${id}` });
    $('views').append(v.root);
    tabs[id] = el('button', { id: `t-${id}`, role: 'tab', textContent: v.title, onclick: () => { location.hash = id; }, 'aria-controls': `v-${id}` });
    document.querySelector('.tabs').append(tabs[id]);
  }
  document.querySelector('.tabs').addEventListener('keydown', e => {
    const ids = Object.keys(VIEWS), i = ids.indexOf(S.view) + (e.key === 'ArrowRight') - (e.key === 'ArrowLeft');
    if (/^Arrow(Left|Right)$/.test(e.key)) { location.hash = ids[(i + ids.length) % ids.length]; tabs[ids[(i + ids.length) % ids.length]].focus(); e.preventDefault(); }
  });
}
function route() {
  const id = location.hash.slice(1); const next = VIEWS[id] ? id : 'coverage';
  if (next !== S.view) { $('panel').classList.add('shut'); tip.hide(); const bar = $('bar'); if (bar.getBoundingClientRect().top <= 0) window.scrollTo(0, $('strip').parentElement.offsetTop - bar.offsetHeight); }
  set({ view: next });
}
function chips() {
  const list = [];
  if (S.what) list.push([M.label(S.what), { what: null }]);
  if (S.who) list.push([M.person.get(S.who).name, { who: null }]);
  if (S.range) list.push([rangeText(), { range: null }]);
  if (list.length > 1) list.push(['Clear all', { what: null, who: null, range: null }]);
  $('chips').replaceChildren(...list.map(([t, p]) => el('button', { className: 'chip', onclick: () => set(p), ariaLabel: t === 'Clear all' ? t : `Remove ${t}` }, t, t === 'Clear all' ? null : el('i', { textContent: '×' }))));
}
const ZOOMS = [['All', Infinity], ['Year', 365], ['Month', 30], ['Week', 7], ['Day', 1]];
let zoomButtons, stripKey = '', brush, brushing = false;
function buildTime() {
  const arrow = (t, dir, label) => el('button', { textContent: t, ariaLabel: label, onclick: () => pan(dir * Math.max(1, Math.round((S.range[1] - S.range[0]) * (S.range[1] - S.range[0] > 1 ? .9 : 1)))) });
  zoomButtons = [arrow('‹', -1, 'Earlier'), ...ZOOMS.map(([t, n]) => el('button', { textContent: t, onclick: () => zoom(n) })), arrow('›', 1, 'Later')];
  $('zoom').append(...zoomButtons);
}
function strip() {
  const box = $('strip'), W = box.clientWidth, H = 64, base = 46;
  $('range-label').textContent = rangeText();
  $('range-label').previousSibling.textContent = `${S.who ? M.person.get(S.who).name + ', ' : ''}${M.label(S.what)}, `;
  const kind = M.kind(S.what, S.who); $('strip-stamp').replaceChildren(...[stamp(kind)].filter(Boolean));
  ZOOMS.forEach(([, n], i) => zoomButtons[i + 1].setAttribute('aria-pressed', n === Infinity ? !S.range : !!S.range && S.range[1] - S.range[0] === n));
  zoomButtons[0].disabled = !S.range || S.range[0] <= 0; zoomButtons.at(-1).disabled = !S.range || S.range[1] >= M.days;
  const x = d3.scaleLinear([0, M.days], [0, W]), key = `${W}|${JSON.stringify(S.what)}|${S.who}`;
  if (key !== stripKey && !brushing) {
    stripKey = key;
    // one bar a day, or one a month for a person (people come as monthly totals)
    const monthly = S.who && M.coarse, hours = M.hours(S.what, S.who);
    const bars = monthly ? M.monthly(S.what, S.who) : d3.range(M.days).map(d => [d, d + 1, M.sum(hours, d * 24, d * 24 + 24)]), y = d3.scaleSqrt([0, d3.max(bars, b => b[2]) || 1], [0, base - 4]);
    const svg = d3.select(box).html('').append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img').attr('aria-label', `Activity per ${monthly ? 'month' : 'day'}. Drag to pick dates.`);
    svg.append('path').attr('class', 'days').attr('d', bars.filter(b => b[2]).map(([a, b, v]) => `M${x(a)} ${base}V${base - y(v)}H${Math.max(x(b), x(a) + .5)}V${base}z`).join(''));
    svg.append('path').attr('d', `M0 ${base}H${W}`).attr('stroke', 'var(--line)');
    const long = M.days > 1100, ticks = long ? d3.timeYears(M.date(0), M.date(M.days)) : d3.timeMonths(M.date(0), M.date(M.days));
    const every = long ? Math.max(1, Math.ceil(44 / (W * 365.25 / M.days))) : W < 560 ? 2 : 1;
    svg.selectAll('text').data(ticks.filter(t => (long ? t.getFullYear() : t.getMonth() + t.getFullYear() * 12) % every === 0)).join('text').attr('x', t => x(M.dayOf(t)) + 2).attr('y', H - 3).text(t => d3.timeFormat(long || !t.getMonth() ? '%Y' : '%b')(t)).filter(t => x(M.dayOf(t)) > W - 34).remove();
    brush = d3.brushX().extent([[0, 0], [W, base]]).on('start brush end', ev => {
      if (!ev.sourceEvent) return;
      brushing = ev.type !== 'end';
      if (ev.type === 'start') return;
      if (!ev.selection) return ev.type === 'end' ? set({ range: null }) : 0;
      const a = Math.floor(x.invert(ev.selection[0]) + .25), b = Math.max(a + 1, Math.ceil(x.invert(ev.selection[1]) - .25));
      set({ range: [a, b] });
    });
    svg.append('g').attr('class', 'brush').call(brush).select('.overlay').append('title').text('Drag to pick dates');
  }
  if (!brushing) d3.select(box).select('.brush').call(brush.move, S.range ? S.range.map(x) : null);
}

// ---- draw
function render() {
  for (const id in VIEWS) { const on = id === S.view; VIEWS[id].root.hidden = !on; tabs[id].setAttribute('aria-selected', on); tabs[id].tabIndex = on ? 0 : -1; }
  chips(); strip(); panel($('panel'));
  const v = VIEWS[S.view];
  if (!v.ready) { v.ready = true; v.mount(v.root); }
  v.render();
}
function redraw() { stripKey = ''; for (const v of Object.values(VIEWS)) v.stale = true; render(); }

try {
  M = await loadModel();
  document.documentElement.classList.toggle('real', !M.sample);
  const all = M.sources.reduce((n, s) => n + (s.members || 1), 0), by = k => M.sources.filter(s => s.status === k).reduce((n, s) => n + (s.members || 1), 0);
  const inn = by('ingested'), cat = by('cataloged'), cov = Math.round(100 * (inn + cat) / all);
  $('summary').textContent = `${all} sources in ${M.categories.length} categories. ${inn} ingested and ${cat} cataloged, so ${cov}% covered${M.real.length ? `, ${M.real.length} on real data` : ''}`;
  await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 1500))]);
  buildTabs(); buildTime();
  addEventListener('hashchange', route);
  addEventListener('keydown', e => { if (e.key === 'Escape') { tip.hide(); set({ what: null, who: null, range: null }); } });
  addEventListener('scroll', tip.hide, { passive: true });
  matchMedia('(prefers-color-scheme:dark)').addEventListener('change', redraw);
  let w = innerWidth, t; addEventListener('resize', () => { if (innerWidth === w) return; w = innerWidth; clearTimeout(t); t = setTimeout(redraw, 120); });
  S.view = VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'coverage';
  render();
  document.fonts.ready.then(redraw);
} catch (e) {
  console.error(e);
  $('views').replaceChildren(el('p', { className: 'empty', textContent: `The data could not be loaded. ${e.message}` }));
}
