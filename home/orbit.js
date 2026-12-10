// FIG. 3: one real CSES-01 pass (April 7 2021, 18:23 to 19:00 UTC) from the WebValley dashboard repo.
// Each row of orbit.json's "pass" is [latitude, longitude, altitude km, hhmmss UTC, electron count].
(function () {
  const fig = document.getElementById('orbit'); if (!fig) return;
  const cv = fig.querySelector('canvas'), g = cv.getContext('2d'), svg = document.querySelector('.strip'), range = document.querySelector('.scrub'), read = document.querySelector('.read');
  const D = Math.PI / 180, calm = matchMedia('(prefers-reduced-motion:reduce)').matches, INK = '#141414';
  let data, lon = 62, lat = 8, at = 0, raf = 0, playing = false;
  const kick = () => { if (data && !raf) raf = requestAnimationFrame(draw); };
  function view() { const a = lon * D, b = lat * D, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
    return (la, lo, r) => { const p = la * D, q = lo * D, x = Math.cos(p) * Math.cos(q), y = Math.cos(p) * Math.sin(q), z = Math.sin(p), f = x * ca + y * sa; return [(y * ca - x * sa) * r, (z * cb - f * sb) * r, (f * cb + z * sb) * r]; }; }
  const tall = e => Math.max(0, Math.log10(e / 20)) * .085;
  function draw() {
    raf = 0; const dpr = Math.min(2, devicePixelRatio), w = cv.clientWidth, h = cv.clientHeight; if (!w) return;
    if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); g.translate(w / 2, h / 2); g.scale(1, -1);
    const R = Math.min(w, h) * .345, P = view();
    const line = (pts, close) => { let pen = false; for (const [x, y, z] of pts) { if (z < 0) { pen = false; continue; } pen ? g.lineTo(x * R, y * R) : g.moveTo(x * R, y * R); pen = true; } };
    // far side of the pass, hidden where the globe covers it
    const hid = p => p[2] < 0 && p[0] * p[0] + p[1] * p[1] < 1;
    g.strokeStyle = '#d4d4cf'; g.lineWidth = .75; g.beginPath();
    for (let a = -180; a < 180; a += 30) { const l = []; for (let b = -90; b <= 90; b += 5) l.push(P(b, a, 1)); line(l); }
    for (let b = -60; b <= 60; b += 30) { const l = []; for (let a = -180; a <= 180; a += 5) l.push(P(b, a, 1)); line(l); } g.stroke();
    g.strokeStyle = INK; g.lineWidth = .8; g.lineJoin = 'round'; g.beginPath();
    for (const r of data.land) { const l = []; for (let k = 0; k < r.length; k += 2) l.push(P(r[k + 1], r[k], 1)); line(l); } g.stroke();
    g.lineWidth = 1.75; g.beginPath(); g.arc(0, 0, R, 0, 7); g.stroke();
    // the count at each point, drawn straight up from the path
    const n = data.pass.length; 
    for (const past of [false, true]) { g.strokeStyle = past ? INK : '#b9b9b4'; g.lineWidth = past ? 1 : .8; g.beginPath();
      data.pass.forEach((s, i) => { if (i % 5 || (i <= at) !== past) return; const r = 1 + s[2] / 6371, a = P(s[0], s[1], r), b = P(s[0], s[1], r + tall(s[4])); if (hid(a) || hid(b)) return; g.moveTo(a[0] * R, a[1] * R); g.lineTo(b[0] * R, b[1] * R); }); g.stroke(); }
    g.strokeStyle = INK; g.lineWidth = 1.75; g.beginPath(); let pen = false;
    for (const s of data.pass) { const a = P(s[0], s[1], 1 + s[2] / 6371); if (hid(a)) { pen = false; continue; } pen ? g.lineTo(a[0] * R, a[1] * R) : g.moveTo(a[0] * R, a[1] * R); pen = true; } g.stroke();
    // the satellite
    const s = data.pass[at], c = P(s[0], s[1], 1 + s[2] / 6371), nx = data.pass[Math.min(n - 1, at + 3)], pv = data.pass[Math.max(0, at - 3)];
    if (!hid(c)) { const a = P(nx[0], nx[1], 1.08), b = P(pv[0], pv[1], 1.08); g.save(); g.translate(c[0] * R, c[1] * R); g.rotate(Math.atan2(a[1] - b[1], a[0] - b[0])); g.fillStyle = '#fdfdfb'; g.lineWidth = 1.5; 
      for (const [x, y, ww, hh] of [[-7, -7, 14, 14], [-5, 9, 10, 20], [-5, -29, 10, 20]]) { g.fillRect(x, y, ww, hh); g.strokeRect(x, y, ww, hh); }
      g.beginPath(); for (const k of [14, 19, 24, -14, -19, -24]) { g.moveTo(-5, k); g.lineTo(5, k); } g.moveTo(0, 7); g.lineTo(0, 9); g.moveTo(0, -7); g.lineTo(0, -9); g.lineWidth = 1; g.stroke(); g.restore(); }
  }
  const X = la => 64 + (la + 70.2) / 139.2 * 690, Y = e => 200 - (Math.log10(Math.max(10, e)) - 1) / 5 * 185;
  let mark;
  function strip() {
    let t = '<path d="M64 10V200H754" stroke-width="1.25"/>';
    for (const [e, l] of [[10, '10'], [1e2, '100'], [1e3, '1k'], [1e4, '10k'], [1e5, '100k'], [1e6, '1M']]) t += `<path d="M58 ${Y(e)}H64"/><text x="52" y="${Y(e) + 5}" text-anchor="end">${l}</text>`;
    for (const la of [-60, -30, 0, 30, 60]) t += `<path d="M${X(la)} 200v6"/><text x="${X(la)}" y="228" text-anchor="middle">${la ? Math.abs(la) + '° ' + (la < 0 ? 'S' : 'N') : 'Equator'}</text>`;
    t += `<path stroke-width="1.5" stroke-linejoin="round" d="M${data.pass.map(s => X(s[0]).toFixed(1) + ' ' + Y(s[4]).toFixed(1)).join('L')}"/><g class="mark"><path d="M0 10V200" stroke-width="1"/><circle r="5" fill="#fdfdfb" stroke="#141414" stroke-width="1.5"/></g>`;
    svg.innerHTML = t; mark = svg.querySelector('.mark');
  }
  function set(i) {
    at = Math.max(0, Math.min(data.pass.length - 1, Math.round(i))); range.value = at; const s = data.pass[at];
    mark.setAttribute('transform', `translate(${X(s[0])} 0)`); mark.lastChild.setAttribute('cy', Y(s[4]));
    const t = s[3]; read.innerHTML = `<span>${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4)} UTC</span><span>${Math.abs(s[0]).toFixed(1)}° ${s[0] < 0 ? 'S' : 'N'}, ${s[1].toFixed(1)}° E</span><span>${Math.round(s[2])} km up</span><span>${s[4].toLocaleString('en-US')} electrons</span>`;
    range.setAttribute('aria-valuetext', read.textContent); kick();
  }
  const stop = () => { playing = false; };
  range.addEventListener('input', () => { stop(); set(+range.value); });
  function pick(e) { if (!data) return; stop(); const b = svg.getBoundingClientRect(), x = (e.clientX - b.left) / b.width * 760, la = (x - 64) / 690 * 139.2 - 70.2; let best = 0; data.pass.forEach((s, i) => { if (Math.abs(s[0] - la) < Math.abs(data.pass[best][0] - la)) best = i; }); set(best); }
  svg.addEventListener('pointermove', pick); svg.addEventListener('pointerdown', pick);
  let last = null;
  cv.addEventListener('pointerdown', e => { last = [e.clientX, e.clientY]; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener('pointermove', e => { if (!last) return; lon -= (e.clientX - last[0]) * .35; lat = Math.max(-80, Math.min(80, lat + (e.clientY - last[1]) * .3)); last = [e.clientX, e.clientY]; kick(); });
  for (const n of ['pointerup', 'pointercancel']) cv.addEventListener(n, () => { last = null; });
  let started = false;
  new IntersectionObserver(async (es, io) => {
    if (!es.some(e => e.isIntersecting) || started) return; started = true; io.disconnect();
    data = await (await fetch('/home/orbit.json')).json(); strip(); set(calm ? data.pass.length - 1 : 0); new ResizeObserver(kick).observe(cv);
    if (calm) return;
    // play the pass once, when the globe is properly in view
    new IntersectionObserver((e2, io2) => { if (!e2[0].isIntersecting) return; io2.disconnect(); playing = true; let t0 = 0; requestAnimationFrame(function f(t) { if (!playing) return; t0 ||= t; const k = (t - t0) / 14000; set(k * 559); if (k < 1) requestAnimationFrame(f); }); }, { threshold: .5 }).observe(cv);
  }, { rootMargin: '600px 0px' }).observe(fig);
})();
