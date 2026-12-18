// 저장소 연결 층: Firebase Realtime Database, 또는 오프라인 연습용 메모리 저장소
(function (root) {
  const FB = 'https://www.gstatic.com/firebasejs/13.4.0/';

  root.makeFirebaseNet = async function (config) {
    const [appM, authM, dbm] = await Promise.all([
      import(FB + 'firebase-app.js'),
      import(FB + 'firebase-auth.js'),
      import(FB + 'firebase-database.js')
    ]);
    const app = appM.initializeApp(config);
    const auth = authM.getAuth(app);
    const db = dbm.getDatabase(app);
    const user = await new Promise((resolve, reject) => {
      let tried = false;
      const stop = authM.onAuthStateChanged(auth, u => {
        if (u) { stop(); resolve(u); }
        else if (!tried) { tried = true; authM.signInAnonymously(auth).catch(reject); }
      }, reject);
    });
    const R = p => dbm.ref(db, p);
    return {
      uid: user.uid,
      get: async p => (await dbm.get(R(p))).val(),
      set: (p, v) => dbm.set(R(p), v),
      update: m => dbm.update(dbm.ref(db), m),
      remove: p => dbm.remove(R(p)),
      watch: (p, cb, err) => dbm.onValue(R(p), s => cb(s.val()), err),
      watchLobby: (cb, err) => dbm.onValue(
        dbm.query(R('lobby'), dbm.orderByChild('updatedAt'), dbm.limitToLast(12)),
        s => { const out = []; s.forEach(c => { out.push(c.val()); }); cb(out); }, err),
      onConnected: cb => dbm.onValue(R('.info/connected'), s => cb(!!s.val())),
      onDisconnectUpdate: (p, v) => dbm.onDisconnect(R(p)).update(v),
      cancelDisconnect: p => dbm.onDisconnect(R(p)).cancel()
    };
  };

  // 경로 트리 저장소. shared면 같은 브라우저의 창끼리 localStorage로 공유(테스트용)
  root.makeTreeNet = function (opt) {
    const KEY = 'dalmuti-treedb';
    let mem = {};
    const load = () => {
      if (!opt.shared) return mem;
      try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { return {}; }
    };
    const save = t => {
      if (opt.shared) { try { localStorage.setItem(KEY, JSON.stringify(t)); } catch (e) {} } else mem = t;
      fire();
    };
    const parts = p => p.split('/').filter(Boolean);
    const getAt = (t, p) => {
      let x = t;
      for (const k of parts(p)) { if (x == null || typeof x !== 'object') return null; x = x[k]; }
      return x === undefined ? null : x;
    };
    const setAt = (t, p, v) => {
      const ks = parts(p);
      let x = t;
      for (let i = 0; i < ks.length - 1; i++) {
        if (x[ks[i]] == null || typeof x[ks[i]] !== 'object') x[ks[i]] = {};
        x = x[ks[i]];
      }
      const last = ks[ks.length - 1];
      if (v == null) delete x[last];
      else x[last] = JSON.parse(JSON.stringify(v));
    };
    const watchers = new Set();
    function fire() { for (const w of watchers) setTimeout(() => { if (watchers.has(w)) w(); }, 0); }
    if (opt.shared) addEventListener('storage', e => { if (e.key === KEY) fire(); });
    function watch(p, cb) {
      let last;
      const w = () => {
        const v = getAt(load(), p);
        const j = JSON.stringify(v);
        if (j !== last) { last = j; cb(v == null ? null : JSON.parse(j)); }
      };
      watchers.add(w);
      setTimeout(() => { if (watchers.has(w)) w(); }, 0);
      return () => watchers.delete(w);
    }
    return {
      uid: opt.uid,
      get: async p => { const v = getAt(load(), p); return v == null ? null : JSON.parse(JSON.stringify(v)); },
      set: async (p, v) => { const t = load(); setAt(t, p, v); save(t); },
      update: async m => { const t = load(); for (const k of Object.keys(m)) setAt(t, k, m[k]); save(t); },
      remove: async p => { const t = load(); setAt(t, p, null); save(t); },
      watch,
      watchLobby: cb => watch('lobby', v => cb(Object.values(v || {}).sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0)).slice(-12))),
      onConnected: cb => { setTimeout(() => cb(true), 0); return () => {}; },
      onDisconnectUpdate: async () => {},
      cancelDisconnect: async () => {}
    };
  };
})(window);
