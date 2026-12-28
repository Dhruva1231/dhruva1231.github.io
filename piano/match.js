/* Pick the right lyrics for a score automatically.
 * guessSong(fileName, title, composer) -> a search string from what the score knows about itself.
 * pickLyrics(results, query) -> {best, instrumental, why}, from LRCLIB search results.
 * Covers, remixes and karaoke versions are common in LRCLIB, so results are ranked by how many entries agree on
 * the artist (the original is usually uploaded many times), with junk versions pushed down. */
(function (root) {
  'use strict';

  const JUNK = /\b(cover|karaoke|remix|re-?mix|mix\)|live|acoustic|instrumental|sped ?up|slowed|nightcore|tribute|lullaby|piano version|8d|reverb|edit\)|version\)|bootleg|parody|tiktok|lirik|terjemahan|lyrics?|letra|tradu[cç][aã]o|traduzione|translation|subtitulad[ao]|sub espa)/i;
  // file-name words that describe the arrangement, not the song ("Piano Man" must survive, so "piano" alone stays)
  const NOISE = /\b(for piano|piano solo|solo piano|piano version|piano arrangement|piano cover|piano tutorial|easy piano|piano easy|sheet music|arr\.?|arranged|arrangement|tutorial|musescore|intermediate|advanced|beginner|easy|full version|full|hook|chorus|intro|pdf|final|v\d+)\b/gi;

  const norm = s => (s || '').toLowerCase()
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

  function primaryArtist(a) {
    return norm(String(a || '').split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bfeaturing\b|\bx\b|\band\b|;|\/)\s*/i)[0]);
  }

  function guessSong(fileName, title, composer) {
    let base = String(fileName || '').replace(/\.[a-z0-9]+$/i, '');
    base = base.replace(/[_]+/g, ' ').replace(/\(\s*\d+\s*[\/ ]\s*\d+\s*\)/g, ' ').replace(/\s+-\s+/g, ' ');
    const parts = [base];
    // OMR usually gives no title; MusicXML exports do. Use them when they add something.
    for (const extra of [title, composer]) {
      const e = norm(extra);
      if (e && !norm(base).includes(e) && !/^(untitled|title|composer|score)/.test(e)) parts.push(extra);
    }
    return norm(parts.join(' ').replace(NOISE, ' ')).replace(/\s+/g, ' ').trim();
  }

  function pickLyrics(results, query) {
    const q = ' ' + norm(query) + ' ';
    const rs = (results || []).filter(Boolean);
    if (!rs.length) return { best: null, instrumental: false, why: 'no results' };
    const withWords = rs.filter(r => (r.synced || r.plain || r.syncedLyrics || r.plainLyrics));
    const instr = rs.filter(r => r.instrumental).length;
    if (!withWords.length || instr / rs.length >= 0.5) {
      return { best: null, instrumental: instr > 0, why: instr ? 'instrumental' : 'no lyrics' };
    }
    // how many results agree on each artist (counting artists named inside the track title, "Stay - Rihanna")
    const freq = new Map();
    const artistsOf = r => {
      const set = new Set([primaryArtist(r.artist || r.artistName)]);
      const t = String(r.track || r.trackName || '');
      for (const piece of t.split(/\s+-\s+/).slice(0, 3)) set.add(primaryArtist(piece));
      return [...set].filter(a => a && a.length > 1);
    };
    for (const r of rs) for (const a of artistsOf(r)) freq.set(a, (freq.get(a) || 0) + 1);

    // titles that many results share: an "artist" equal to one of these is a mislabelled upload
    const titleFreq = new Map();
    for (const r of rs) {
      const t = norm(r.track || r.trackName);
      titleFreq.set(t, (titleFreq.get(t) || 0) + 1);
    }

    let best = null, bestScore = -Infinity;
    for (const r of withWords) {
      const artist = primaryArtist(r.artist || r.artistName);
      const text = `${r.track || r.trackName} ${r.artist || r.artistName} ${r.album || r.albumName || ''}`;
      let s = (freq.get(artist) || 0);
      if (artist && q.includes(' ' + artist + ' ')) s += 6;          // the file name says who sings it
      if (JUNK.test(text)) s -= 8;
      if ((titleFreq.get(artist) || 0) >= 3) s -= 30;                 // artist field holds the song title
      if (r.synced || r.syncedLyrics) s += 2;
      const track = norm(String(r.track || r.trackName).split(/\s+-\s+/).find(p => !artist || norm(p) !== artist) || '');
      if (track && q.includes(' ' + track + ' ')) s += 3;              // the title matches the file name
      if (s > bestScore) { bestScore = s; best = r; }
    }
    return { best, instrumental: false, why: 'score ' + bestScore };
  }

  const api = { guessSong, pickLyrics, norm };
  if (typeof module !== 'undefined') module.exports = api;
  else root.PianoFollowMatch = api;
})(this);
