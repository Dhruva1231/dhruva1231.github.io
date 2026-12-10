// FIGS. 3C-3D: days the WebValley2024/space-anomaly models flagged, against the earthquakes and solar flares in
// WebValley2024/anomalydetection-notebooks. anomaly.json: k = how many of six models flagged each day (-1 = under 30 minutes
// of data); a day counts as flagged at 3 or more. lagQuake and lagFlare = share of days flagged, 10 days before to 10 after.
(function () {
  const svg = document.querySelector('.year'); if (!svg) return;
  const bars = document.querySelector('.lags'), range = document.querySelector('.day'), read = document.querySelector('.dayread');
  const X = d => 8 + d / 365 * 744, MIN = 3, NS = t => `<text ${t}</text>`;
  let A, mark, Q = {}, F = {};
  const date = d => new Date(Date.UTC(2021, 9, 1 + d));
  function year() {
    let t = '', hi = '', lo = '', no = '', q = '', f = '';
    A.k.forEach((k, d) => { const x = X(d).toFixed(1); if (k < 0) no += `M${x} 104v6`; else if (k) { const p = `M${x} 110v${-k * 11}`; k >= MIN ? hi += p : lo += p; } });
    for (const [d] of A.flares) f += `M${X(d).toFixed(1)} 190v-30`;
    for (const [d, m] of A.quakes) q += `M${X(d).toFixed(1)} 290v${(-8 - (m - 6) * 26).toFixed(1)}`;
    t += `<path d="${lo}" style="stroke:#b9b9b4" stroke-width="1.6"/><path d="${no}" style="stroke:#d4d4cf" stroke-width="2"/><path d="${hi}" stroke-width="2"/><path d="${f}" stroke-width="1.6"/><path d="${q}" stroke-width="1.2"/>`;
    for (const [y, l] of [[110, 'Flagged by the models'], [190, 'Strong solar flares'], [290, 'Earthquakes, magnitude 6 and up']]) t += `<path d="M8 ${y}H752"/>` + NS(`x="8" y="${y - (y === 110 ? 78 : y === 190 ? 42 : 62)}">${l}`);
    [['Oct 2021', 0, 'start'], ['Jan 2022', 92, 'middle'], ['Apr', 182, 'middle'], ['Jul', 273, 'middle']].forEach(([l, d, a]) => { t += `<path d="M${X(d)} 290v8"/>` + NS(`x="${X(d)}" y="326" text-anchor="${a}">${l}`); });
    svg.innerHTML = t + '<path class="cross" d="M0 40V290" stroke-width="1" stroke-dasharray="3 3"/>'; mark = svg.lastChild;
  }
  function lags() {
    let t = '';
    const Y = v => 260 - v / .4 * 190;
    [['Earthquakes', A.lagQuake, 48], ['Solar flares', A.lagFlare, 428]].forEach(([name, v, x0]) => {
      const w = 316, s = w / 21;
      t += NS(`x="${x0}" y="32" class="name">${name}`);
      v.forEach((p, i) => { const on = i >= 10 && i <= 13; t += `<path d="M${(x0 + i * s + 1.5).toFixed(1)} 260V${Y(p).toFixed(1)}h${(s - 3).toFixed(1)}V260" style="fill:${on ? '#141414' : '#fdfdfb'}" stroke-width="1"/>`; });
      t += `<path d="M${x0} 260H${x0 + w}" stroke-width="1.25"/><path d="M${x0} ${Y(A.base)}H${x0 + w}" stroke-dasharray="5 4"/>`;
      for (const [i, l] of [[0, '10 before'], [10, 'Day 0'], [20, '10 after']]) t += NS(`x="${i ? i === 20 ? x0 + w : x0 + 10.5 * s : x0}" y="290" text-anchor="${i ? i === 20 ? 'end' : 'middle' : 'start'}">${l}`);
    });
    for (const p of [0, .2, .4]) t += NS(`x="40" y="${Y(p) + 5}" text-anchor="end">${p * 100}%`);
    bars.innerHTML = t;
  }
  function set(d) {
    d = Math.max(0, Math.min(364, Math.round(d))); range.value = d; mark.setAttribute('transform', `translate(${X(d)} 0)`);
    const k = A.k[d], when = date(d).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }), ev = [];
    if (F[d]) ev.push(`${F[d]} flare`); if (Q[d]) ev.push(`M${Q[d][0].toFixed(1)}, ${Q[d][1]}`);
    const out = [when, k < 0 ? 'Not enough data' : `${k} of 6 models flagged it`, ev.join(' and ') || 'No quake or flare'];
    read.replaceChildren(...out.map(s => Object.assign(document.createElement('span'), { textContent: s }))); range.setAttribute('aria-valuetext', out.join(', '));
  }
  const pick = e => { if (!A) return; const b = svg.getBoundingClientRect(); set(((e.clientX - b.left) / b.width * 760 - 8) / 744 * 365); };
  svg.addEventListener('pointermove', pick); svg.addEventListener('pointerdown', pick); range.addEventListener('input', () => A && set(+range.value));
  new IntersectionObserver(async (es, io) => {
    if (!es.some(e => e.isIntersecting) || A) return; io.disconnect();
    A = await (await fetch('/home/anomaly.json')).json();
    for (const [d, c] of A.flares) F[d] = c; for (const [d, m, p] of A.quakes) if (!Q[d] || m > Q[d][0]) Q[d] = [m, p];
    year(); lags(); set(28);
  }, { rootMargin: '600px 0px' }).observe(svg);
})();
