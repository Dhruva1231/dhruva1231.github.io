// Token counter. Reads /home/tokens.json (daily totals only) and checks for a new copy every minute.
// With no file, the cover line and Sheet 9 stay hidden.
// { generatedAt, totalTokens, totalCost, daily: [{ date: "YYYY-MM-DD", tokens }] }
(function () {
  const parts = document.querySelectorAll('[data-tokens]'), odo = document.querySelector('.odo'); if (!odo) return;
  const $ = q => document.querySelector(q), num = n => Math.round(n).toLocaleString('en-US');
  const day = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
  let seen = '', width = 0;
  function spin(total) {
    const digits = String(Math.round(total)).split('');
    if (digits.length !== width) {
      width = digits.length; odo.style.setProperty('--n', width);
      odo.innerHTML = digits.map((_, i) => '<span class="wheel' + (i && (width - i) % 3 === 0 ? ' mark' : '') + '"><span class="reel">' + '0123456789'.split('').map(k => '<b>' + k + '</b>').join('') + '</span></span>').join('');
      odo.offsetWidth; // lets the first spin start from zero
    }
    odo.querySelectorAll('.reel').forEach((r, i) => { r.style.transform = 'translateY(' + -digits[i] * 10 + '%)'; });
    odo.setAttribute('aria-label', num(total) + ' tokens');
  }
  function chart(daily) {
    const svg = $('.days'), read = $('.days-read');
    const by = new Map(daily.map(d => [d.date, d.tokens])), dates = daily.map(d => d.date).sort(), all = [];
    for (let t = Date.parse(dates[0]); t <= Date.parse(dates[dates.length - 1]); t += 864e5) all.push(new Date(t).toISOString().slice(0, 10));
    const top = Math.max(1, ...by.values()), step = 760 / all.length;
    svg.innerHTML = all.map((d, i) => { const n = by.get(d) || 0, h = n ? Math.max(2, n / top * 190) : 0;
      return '<g data-d="' + d + '" data-n="' + n + '"><rect class="hit" x="' + i * step + '" width="' + step + '" height="200"/><rect x="' + (i * step + step * .15) + '" y="' + (200 - h) + '" width="' + step * .7 + '" height="' + h + '"/></g>'; }).join('') + '<path d="M0 200H760"/>';
    const rest = () => { read.innerHTML = '<span>' + day(all[0]) + '</span><span>' + day(all[all.length - 1]) + '</span>'; }; rest();
    svg.onpointerover = e => { const g = e.target.closest('g'); if (g) read.innerHTML = '<span>' + day(g.dataset.d) + '</span><span>' + num(+g.dataset.n) + ' tokens</span>'; };
    svg.onpointerleave = rest;
  }
  async function load() {
    if (document.hidden) return;
    try {
      const res = await fetch('/home/tokens.json?t=' + Math.floor(Date.now() / 6e4), { cache: 'no-store' }); if (!res.ok) return;
      const d = await res.json(); if (!d.daily || !d.daily.length || !(d.totalTokens > 0) || d.generatedAt === seen) return; seen = d.generatedAt;
      parts.forEach(p => { p.hidden = false; });
      $('.appl').textContent = num(d.totalTokens);
      $('.fee-cost').textContent = '$' + num(d.totalCost);
      $('.fee-days').textContent = num(d.daily.filter(x => x.tokens > 0).length);
      const at = new Date(d.generatedAt).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
      $('.odo-read').innerHTML = '<span>Tokens, including cached ones read again</span><span>Counted ' + at + '</span>';
      spin(d.totalTokens); chart(d.daily);
    } catch (e) { /* keep showing the last count */ }
  }
  load(); setInterval(load, 6e4); document.addEventListener('visibilitychange', load);
})();
