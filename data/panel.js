import { el, glyph, stamp, dmark, DATA, num, count, S, M, set, pick, pickPerson, rangeText } from './app.js';
import { STATUS, SHAPE, KIND } from './model.js';

const d3 = window.d3;
const month = t => { const [y, m, d] = t.split('-').map(Number); return d3.timeFormat(d ? '%b %-d, %Y' : '%b %Y')(new Date(y, m - 1, d || 1)); };
const SENS = { normal: 'Normal', private: 'Private', restricted: 'Restricted, names hidden' };

function spark(what, who) {
  const hours = M.hours(what, who), v = who && M.coarse ? M.monthly(what, who) : d3.range(M.days).map(d => [d, d + 1, M.sum(hours, d * 24, d * 24 + 24)]);
  const y = d3.scaleSqrt([0, d3.max(v, b => b[2]) || 1], [40, 2]), x = d3.scaleLinear([0, M.days], [0, 300]);
  const svg = d3.create('svg').attr('class', 'spark').attr('viewBox', '0 0 300 44').attr('preserveAspectRatio', 'none').attr('aria-hidden', 'true');
  if (S.range) svg.append('rect').attr('x', x(S.range[0])).attr('width', Math.max(2, x(S.range[1]) - x(S.range[0]))).attr('height', 44).attr('fill', 'var(--blue)').attr('fill-opacity', .18);
  svg.append('path').attr('fill', 'var(--r1)').attr('d', v.filter(b => b[2]).map(([a, b, n]) => `M${x(a)} 40V${y(n)}H${Math.max(x(b), x(a) + .4)}V40z`).join(''));
  svg.append('path').attr('stroke', 'var(--line)').attr('d', 'M0 40H300');
  return svg.node();
}
const activity = (what, who) => [el('h4', {}, 'Activity', stamp(M.kind(what, who))), el('p', {}, el('b', { textContent: num(M.total(what, who, S.range)) }), ` events, ${rangeText()}${who && M.coarse ? ', counted in whole months' : ''}`), spark(what, who)];
const when = t => d3.timeFormat('%b %-d, %Y, %-I:%M %p')(new Date(t));
const row = (dl, k, v) => dl.append(el('dt', { textContent: k }), el('dd', {}, v));
const note = (text, n) => `${text}${n ? '' : ' (estimated)'}`;

function source(s) {
  const dl = el('dl'), what = { type: 'source', id: s.id };
  row(dl, 'Status', el('span', { className: `status st-${s.status}` }, glyph(s.status), STATUS[s.status][0]));
  row(dl, 'Category', el('button', { onclick: () => set({ what: { type: 'category', id: s.category } }), textContent: `${s.category}. ${M.cat.get(s.category).name}`, style: 'text-decoration:underline;text-decoration-color:var(--line);text-underline-offset:4px' }));
  row(dl, 'Holds', s.count == null ? 'No data' : note(`${num(s.count)} ${s.unit}`, s.countReal));
  if (s.range) row(dl, 'Dates', note(`${month(s.range[0])} to ${month(s.range[1])}`, s.rangeReal));
  row(dl, 'Shape', SHAPE[s.shape]);
  row(dl, 'Privacy', SENS[s.sensitivity]);
  if (M.real.length) row(dl, 'Data', s.real ? el('span', { className: 'data-row' }, dmark('real'), DATA.real) : s.timed ? el('span', { className: 'data-row' }, dmark('sample'), DATA.sample) : 'Estimate, no activity data');
  if (s.real && s.updated) row(dl, 'Updated', when(s.updated));
  const out = [el('h3', { textContent: s.title }), el('p', { className: 'sub', textContent: s.about }), dl];
  if (s.timed && M.has(s.id, S.who)) out.push(...activity(what, S.who));
  out.push(el('h4', { textContent: s.near.length ? `Linked to ${s.near.length} other${s.near.length > 1 ? 's' : ''}` : 'No links yet' }));
  if (s.near.length) out.push(el('div', { className: 'links' }, ...d3.sort(s.near, l => l.to.category !== s.category, l => l.to.category).map(l =>
    el('button', { onclick: () => set({ what: { type: 'source', id: l.to.id } }) }, el('b', { textContent: l.to.title }), el('small', { textContent: `${KIND[l.kind]}. ${l.why ? l.why + '. ' : ''}${l.to.category === s.category ? 'Same layer.' : `Layer ${l.to.category}.`}${l.unsure ? ' Unconfirmed.' : ''}` })))));
  return el('div', { className: 'source' }, ...out);
}
function category(c) {
  const by = d3.rollup(c.sources, v => v.length, s => s.status), out = [el('h3', { textContent: `${c.id}. ${c.name}` }),
    el('p', { className: 'sub', textContent: Object.keys(STATUS).filter(k => by.get(k)).map(k => `${by.get(k)} ${STATUS[k][0].toLowerCase()}`).join(', ') })];
  if (c.timed) out.push(...activity({ type: 'category', id: c.id }, S.who)); else out.push(el('p', { className: 'sub', textContent: 'Nothing here has timestamps.' }));
  out.push(el('h4', { textContent: 'Sources' }), el('div', { className: 'members' }, ...c.sources.map(s => el('button', { onclick: () => pick('source', s.id), title: STATUS[s.status][0] }, glyph(s.status), s.title))));
  return el('div', { className: 'source' }, ...out);
}
function person(p) {
  const dl = el('dl');
  for (const ch of M.channels) if (p.series[ch]) row(dl, M.byId.get(ch).name, num(M.total({ type: 'source', id: ch }, p.id, S.range)));
  return el('div', { className: 'person' }, el('h3', { textContent: p.name }), el('p', { className: 'sub', textContent: M.peopleReal ? `A real person${/^Person \d+$/.test(p.name) ? ', shown by alias' : ''}. Counts are monthly totals of messages, calls and email.` : `${p.group}. A made up person.` }), ...activity(S.what, p.id), dl);
}
function nothing() {
  return el('div', {}, el('h3', { textContent: 'Nothing picked' }), el('p', { className: 'sub', textContent: 'Pick a source, a category, a person or a range of dates. It filters every view.' }),
    el('dl', {}, ...Object.entries(d3.rollup(M.sources, v => v.length, s => s.status) && STATUS).flatMap(([k, [name]]) => [el('dt', {}, el('span', { className: `status st-${k}` }, glyph(k), name)), el('dd', { textContent: num(M.sources.filter(s => s.status === k).length) })])));
}

let last = '';
export function panel(box) {
  const key = JSON.stringify([S.what, S.who]), any = S.what || S.who, parts = [];
  if (key !== last) { box.scrollTop = 0; if (any && last) box.classList.remove('shut'); last = key; }
  if (S.who) parts.push(person(M.person.get(S.who)));
  if (S.what) parts.push(S.what.type === 'source' ? source(M.byId.get(S.what.id)) : category(M.cat.get(S.what.id)));
  if (!any) { parts.push(nothing()); box.classList.remove('shut'); }
  box.classList.toggle('sheet', !!any);
  const title = [S.who && M.person.get(S.who).name, S.what && M.label(S.what)].filter(Boolean).join(', '), state = el('em');
  const toggle = el('button', { className: 'sheet-toggle', onclick: () => { box.classList.toggle('shut'); sync(); } }, el('span', { textContent: title }), state);
  const sync = () => { state.textContent = box.classList.contains('shut') ? 'Show' : 'Hide'; toggle.setAttribute('aria-expanded', !box.classList.contains('shut')); };
  sync();
  box.replaceChildren(toggle, ...parts);
}
