import { el, tip, head, figStamp, table, num, S, M, pick, pickPerson } from '../app.js';

const d3 = window.d3, color = ch => `var(--c${M.channels.indexOf(ch) + 1})`;
let box, svg, legend, list, refresh;

const live = ch => !S.what || (S.what.type === 'source' ? S.what.id === ch : M.byId.get(ch).category === S.what.id);
function data() {
  const on = M.channels.filter(live), shown = on.length ? on : M.channels;
  return M.people.map(p => { const parts = shown.map(ch => ({ ch, n: p.series[ch] ? M.total({ type: 'source', id: ch }, p.id, S.range) : 0 })).filter(d => d.n); return { p, parts, n: d3.sum(parts, d => d.n) }; });
}
const order = new Map();
function draw() {
  const W = box.clientWidth; if (!W) return;
  const compact = W < 620, R = compact ? W / 2 - 84 : Math.min(W / 2 - 170, 300), pad = compact ? 84 : 140, H = 2 * (R + pad), r0 = compact ? 24 : 34, rows = data(), max = d3.max(rows, d => d.n) || 1;
  const wide = d3.scaleSqrt([0, max], [1, compact ? 12 : 24]), dot = d3.scaleSqrt([0, max], [3, compact ? 7 : 10]);
  svg.attr('viewBox', [-W / 2, -H / 2, W, H]).attr('height', H).html('');
  const g = svg.selectAll('g').data(rows).join('g').attr('class', d => 'spoke' + (!d.n || (S.who && S.who !== d.p.id) ? ' off' : '') + (S.who === d.p.id ? ' on' : ''))
    .attr('transform', d => `rotate(${order.get(d.p.id) * 360 / rows.length - 90})`)
    .on('click', (ev, d) => { tip.hide(); pickPerson(d.p.id); })
    .on('pointermove', (ev, d) => ev.pointerType === 'mouse' && tip.show(ev, d.p.name, `${num(d.n)} events`, ...d.parts.map(x => `${M.byId.get(x.ch).name} ${num(x.n)}`), M.peopleReal ? '' : 'Sample data')).on('pointerleave', tip.hide);
  g.append('rect').attr('class', 'hit').attr('x', r0).attr('y', -R * Math.PI / rows.length).attr('width', R + pad - r0).attr('height', 2 * R * Math.PI / rows.length);
  g.each(function (d) {
    const spoke = d3.select(this), w = wide(d.n), used = d.parts.length ? Math.max(w, d.parts.length * 1.5) : 0; let y = -used / 2;
    if (!d.n) spoke.append('path').attr('d', `M${r0} 0H${R}`).attr('stroke', 'var(--line)');
    const widths = d.parts.map(x => Math.max(1.2, x.n / d.n * w)), k = used / d3.sum(widths);
    d.parts.forEach((x, i) => { const h = widths[i] * k, gap = h > 3 ? .8 : 0; spoke.append('rect').attr('class', 'strand').attr('x', r0).attr('width', R - r0).attr('y', y).attr('height', Math.max(.9, h - gap)).attr('fill', color(x.ch)); y += h; });
    spoke.append('circle').attr('cx', R).attr('r', dot(d.n));
    const deg = order.get(d.p.id) * 360 / rows.length, flip = deg >= 180, gap = R + dot(d.n) + 6, [first, lastName] = d.p.name.split(' ');
    spoke.append('text').attr('dy', '.34em').attr('transform', flip ? `rotate(180)translate(${-gap},0)` : `translate(${gap},0)`).attr('text-anchor', flip ? 'end' : 'start').style('font-size', compact ? '13px' : null).text(compact && lastName && !M.peopleReal ? `${first} ${lastName[0]}.` : d.p.name);
  });
  svg.append('circle').attr('r', r0 - 2).attr('fill', 'var(--ink)');
  svg.append('text').attr('class', 'me').attr('dy', '.34em').text('Me');
  const ranked = d3.sort(rows, d => -d.n);
  list.replaceChildren(...ranked.map(d => { const bar = el('span', { className: 'b' }); for (const x of d.parts) { const i = el('i'); i.style.cssText = `width:${x.n / max * 100}%;background:${color(x.ch)}`; bar.append(i); } return el('button', { onclick: () => pickPerson(d.p.id), ariaPressed: S.who === d.p.id }, el('span', { textContent: d.p.name }), bar, el('span', { className: 'n', textContent: num(d.n) })); }));
}
export default {
  title: 'People',
  mount(root) {
    d3.sort(M.people, p => -M.total(null, p.id, null)).forEach((p, i) => order.set(p.id, i));
    head(root, 5, 'People', M.peopleReal
      ? `Me in the middle and the ${M.people.length} people I message, call and email most, busiest first, clockwise from the top. People appear by first name and last initial, family by relation, and the rest by alias. A wider line means more back and forth, and each line is split by channel. Counts are monthly totals, so picking a person filters every view by month.`
      : `Me in the middle and ${M.people.length} made up people around me, busiest first, clockwise from the top. A wider line means more back and forth, and each line is split by channel. Pick a person to see only them everywhere.`);
    figStamp(root, M.peopleReal ? null : 'sample');
    root.append(legend = el('div', { className: 'legend' }), box = el('div'), list = el('div', { className: 'plist' }));
    svg = d3.select(box).append('svg').attr('class', 'ppl').attr('role', 'img').attr('aria-label', 'People and how much I talk with each one. The same numbers are in the list below.');
    const group = !M.peopleReal;
    refresh = table(root, ['Person', ...(group ? ['Group'] : []), ...M.channels.map(ch => '#' + M.byId.get(ch).name)], () => M.people.map(p => [p.name, ...(group ? [p.group] : []), ...M.channels.map(ch => p.series[ch] ? M.total({ type: 'source', id: ch }, p.id, S.range) : 0)]));
  },
  render() {
    this.stale = false;
    legend.replaceChildren(...M.channels.map(ch => { const k = el('span', { className: 'key' }); k.style.background = color(ch); return el('button', { onclick: () => pick('source', ch), ariaPressed: S.what?.type === 'source' && S.what.id === ch }, k, M.byId.get(ch).name); }),
      ...(S.what && !M.channels.some(live) ? [el('span', { textContent: `${M.label(S.what)} does not link to people, so every channel is shown.` })] : []));
    draw(); refresh();
  },
};
