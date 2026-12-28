/* Storage for Piano Follow.
 * With the local server (python3 server.py): scores and lyric syncs live in ~/piano-follow/library, and PDF/.mscz
 * files are converted there.
 * Hosted as static files (dhruvasharma.com/piano): scores and lyric syncs are kept in this browser (IndexedDB), and
 * lyrics are searched on LRCLIB directly from the page. Nothing is uploaded anywhere. */
(function () {
  'use strict';

  const LRCLIB = 'https://lrclib.net/api/search?';
  const DB_NAME = 'piano-follow', DB_VER = 1;
  let dbp = null;

  function db() {
    if (!dbp) {
      dbp = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VER);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains('scores')) d.createObjectStore('scores', { keyPath: 'name' });
          if (!d.objectStoreNames.contains('lyrics')) d.createObjectStore('lyrics');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbp;
  }

  async function tx(store, mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(store, mode);
      const s = t.objectStore(store);
      let out;
      const r = fn(s);
      if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  const Store = {
    hasServer: false,
    audiveris: false,
    mscore: false,

    /** Find out whether the local server is behind this page. Resolves to true/false. */
    ready: null,

    base: '',        // where the Mac app answers: '' (same site) or 'http://127.0.0.1:8770/'
    remote: false,   // true when this is the website talking to the Mac app

    async probe() {
      if (await this.tryBase('', 4000)) return true;
      this.hasServer = false;
      // On the website, also look for the Mac app (it accepts requests from dhruvasharma.com only). Chrome asks
      // once whether this site may connect to apps on this device, and holds the request until you answer, so
      // don't wait for it here: switch over whenever it connects.
      if (location.protocol === 'https:') {
        this.tryBase('http://127.0.0.1:8770/', 0).then(ok => {
          if (ok) window.dispatchEvent(new Event('pf-store-change'));
        });
      }
      return false;
    },

    async tryBase(base, timeoutMs) {
      try {
        const opts = { cache: 'no-store' };
        let timer = null;
        if (timeoutMs) {
          const ctl = new AbortController();
          timer = setTimeout(() => ctl.abort(), timeoutMs);
          opts.signal = ctl.signal;
        }
        const r = await fetch(base + 'api/status', opts);
        clearTimeout(timer);
        if (!r.ok) return false;
        const s = await r.json();
        if (!s || typeof s.audiveris !== 'boolean') return false;
        this.base = base;
        this.remote = !!base;
        this.hasServer = true;
        this.audiveris = s.audiveris;
        this.mscore = !!s.mscore;
        return true;
      } catch (e) {
        return false;
      }
    },

    /** Keep a copy of a score. Returns {name, url?}. */
    async saveScore(file, buf) {
      if (this.hasServer) {
        const r = await fetch(this.base + 'api/import?name=' + encodeURIComponent(file.name), { method: 'POST', body: file });
        const j = await r.json().catch(() => ({ error: 'Bad server response' }));
        if (!r.ok || j.error) throw new Error(j.error || r.statusText);
        return j;
      }
      await tx('scores', 'readwrite', s => s.put({ name: file.name, data: buf, added: Date.now() }));
      return { name: file.name };
    },

    /** Convert a PDF/.mscz on the local server. Returns {name, url, note}. */
    async convert(file) {
      if (!this.hasServer) throw new Error('offline');
      return this.saveScore(file);
    },

    /** [{name, kind:'score'|'audio', ref}] */
    async list() {
      if (this.hasServer) {
        const items = await (await fetch(this.base + 'api/library')).json();
        return items.map(it => ({ name: it.name, kind: it.kind, ref: it.url }));
      }
      const all = (await tx('scores', 'readonly', s => s.getAll())) || [];
      all.sort((a, b) => b.added - a.added);
      return all.map(it => ({ name: it.name, kind: 'score', ref: 'idb:' + it.name }));
    },

    /** Fetch a library entry's bytes. Returns {name, buf}. */
    async open(ref) {
      if (ref.startsWith('idb:')) {
        const name = ref.slice(4);
        const it = await tx('scores', 'readonly', s => s.get(name));
        if (!it) throw new Error('Not in this browser any more');
        return { name, buf: it.data };
      }
      const url = ref.startsWith('/') && this.base ? this.base + ref.slice(1) : ref;
      const r = await fetch(url);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return { name: decodeURIComponent(ref.split('/').pop()), buf: await r.arrayBuffer() };
    },

    async removeScore(name) {
      if (this.hasServer) return;
      await tx('scores', 'readwrite', s => s.delete(name));
      await tx('lyrics', 'readwrite', s => s.delete(name));
    },

    async loadLyrics(scoreName) {
      if (this.hasServer) {
        return (await fetch(this.base + 'api/lyrics?score=' + encodeURIComponent(scoreName))).json();
      }
      return (await tx('lyrics', 'readonly', s => s.get(scoreName))) || null;
    },

    async saveLyrics(scoreName, doc) {
      if (this.hasServer) {
        return fetch(this.base + 'api/lyrics?score=' + encodeURIComponent(scoreName), { method: 'POST', body: JSON.stringify(doc) });
      }
      return tx('lyrics', 'readwrite', s => (doc ? s.put(doc, scoreName) : s.delete(scoreName)));
    },

    /** Search LRCLIB. Only the title and artist leave the page. */
    async searchLyrics(track, artist, freeText) {
      if (this.hasServer) {
        const r = await fetch(this.base + `api/lyrics/search?track=${encodeURIComponent(track || '')}&artist=${encodeURIComponent(artist || '')}&q=${encodeURIComponent(freeText || '')}`);
        const items = await r.json();
        if (!r.ok || items.error) throw new Error(items.error || r.statusText);
        return items;
      }
      const q = new URLSearchParams();
      if (freeText) q.set('q', freeText);
      else {
        q.set('track_name', track);
        if (artist) q.set('artist_name', artist);
      }
      let data;
      try {
        const r = await fetch(LRCLIB + q.toString());
        if (!r.ok) throw new Error('HTTP ' + r.status);
        data = await r.json();
      } catch (e) {
        throw new Error('Lyrics search failed (are you online?): ' + (e.message || e));
      }
      return data.slice(0, 20).map(d => ({
        instrumental: !!d.instrumental, id: d.id, track: d.trackName, artist: d.artistName, album: d.albumName,
        duration: d.duration, synced: d.syncedLyrics, plain: d.plainLyrics,
      }));
    },
  };

  Store.ready = Store.probe();
  window.PianoFollowStore = Store;
})();
