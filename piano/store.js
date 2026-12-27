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

    async probe() {
      try {
        const r = await fetch('api/status', { cache: 'no-store' });
        if (!r.ok) throw new Error(r.status);
        const s = await r.json();
        this.hasServer = true;
        this.audiveris = !!s.audiveris;
        this.mscore = !!s.mscore;
      } catch (e) {
        this.hasServer = false;
      }
      return this.hasServer;
    },

    /** Keep a copy of a score. Returns {name, url?}. */
    async saveScore(file, buf) {
      if (this.hasServer) {
        const r = await fetch('api/import?name=' + encodeURIComponent(file.name), { method: 'POST', body: file });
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
        const items = await (await fetch('api/library')).json();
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
      const r = await fetch(ref);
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
        return (await fetch('api/lyrics?score=' + encodeURIComponent(scoreName))).json();
      }
      return (await tx('lyrics', 'readonly', s => s.get(scoreName))) || null;
    },

    async saveLyrics(scoreName, doc) {
      if (this.hasServer) {
        return fetch('api/lyrics?score=' + encodeURIComponent(scoreName), { method: 'POST', body: JSON.stringify(doc) });
      }
      return tx('lyrics', 'readwrite', s => (doc ? s.put(doc, scoreName) : s.delete(scoreName)));
    },

    /** Search LRCLIB. Only the title and artist leave the page. */
    async searchLyrics(track, artist) {
      if (this.hasServer) {
        const r = await fetch(`api/lyrics/search?track=${encodeURIComponent(track)}&artist=${encodeURIComponent(artist)}`);
        const items = await r.json();
        if (!r.ok || items.error) throw new Error(items.error || r.statusText);
        return items;
      }
      const q = new URLSearchParams();
      q.set('track_name', track);
      if (artist) q.set('artist_name', artist);
      let data;
      try {
        const r = await fetch(LRCLIB + q.toString());
        if (!r.ok) throw new Error('HTTP ' + r.status);
        data = await r.json();
      } catch (e) {
        throw new Error('Lyrics search failed (are you online?): ' + (e.message || e));
      }
      return data.slice(0, 20).filter(d => !d.instrumental).map(d => ({
        id: d.id, track: d.trackName, artist: d.artistName, album: d.albumName,
        duration: d.duration, synced: d.syncedLyrics, plain: d.plainLyrics,
      }));
    },
  };

  Store.ready = Store.probe();
  window.PianoFollowStore = Store;
})();
