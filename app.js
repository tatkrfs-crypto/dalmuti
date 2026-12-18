// Dalmuti 온라인 — 화면과 실시간 연결
// 방장 기기가 판정을 맡는다: 방장만 전체 상태(full)를 갖고, 공개 상태(pub)와 각자의 손패(hands/<uid>)를 나눠 쓴다.
// 다른 사람은 자기 요청(req/<uid>)만 쓰고, 방장이 그걸 규칙대로 처리한다.
{
  const D = window.Dal;
  const J = D.JESTER;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  const parse = v => { try { return v && v.s ? JSON.parse(v.s) : null; } catch (e) { return null; } };
  const clone = o => JSON.parse(JSON.stringify(o));
  const BOT_NAMES = ['봇 아서', '봇 베티', '봇 찰리', '봇 도라', '봇 에디', '봇 피오나', '봇 구스', '봇 헬렌'];
  const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

  let net = null, me = null, online = false, linkUp = true;
  let code = null, meta = null, members = [], pub = null, mine = null;
  let unsubs = [], rooms = [], loadTimer = null;
  let H = null, hosting = false, hostUnsubs = [], hostChain = Promise.resolve(), inflight = {};
  let sel = {}, phaseKey = '', leaveArm = false, pending = null, leaving = false, wasMember = false;
  let myName = ls.get('dal.name') || '';
  let pendingCode = null;
  let botTimer = null, botKey = '';
  let turnKey = '', turnSince = Date.now(), autoArm = false;
  let chatLog = [], chatSeen = {}, chatOpen = false, unread = 0, lastSend = 0, chatPrimed = false;
  const QUICK = ['ㅋㅋㅋ', '빨리 내~', '와 대박', '패스 ㄱㄱ', '한 판 더?', 'GG'];
  const baseTitle = document.title;

  // ---------- 작은 도우미 ----------
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.h);
    toast.h = setTimeout(() => { t.hidden = true; }, 3000);
  }
  function notice(msg) {
    $('notice').hidden = !msg;
    $('noticeText').textContent = msg || '';
  }
  function tier(r) { return r === J ? 'tj' : r <= 3 ? 't1' : r <= 6 ? 't2' : r <= 9 ? 't3' : 't4'; }
  function cardHTML(r, extra) {
    return '<div class="card r' + r + '"' + (extra || '') + '><span class="n">' + (r === J ? '★' : r) + '</span><span class="cn">' + D.NAMES[r] + '</span></div>';
  }
  function errText(e) {
    const m = String((e && (e.code || e.message)) || e || '');
    if (/PERMISSION_DENIED|permission/i.test(m)) return '권한이 없어서 저장하지 못했어요';
    if (e && e.message && !/firebase/i.test(e.message)) return e.message;
    return '연결이 불안정해요. 다시 시도해 주세요';
  }
  function genCode() {
    let s = '';
    for (let i = 0; i < 4; i++) s += CODE_ABC[Math.floor(Math.random() * CODE_ABC.length)];
    return s;
  }
  function needName() {
    myName = $('nameIn').value.trim().slice(0, 12);
    if (!myName) {
      toast('먼저 내 이름을 적어 주세요');
      $('nameIn').focus();
      return false;
    }
    ls.set('dal.name', myName);
    return true;
  }
  const P = s => 'rooms/' + code + '/' + s;
  const amHost = () => !!(meta && meta.host === me);

  // ---------- 화면에 쓸 상태 ----------
  // 방장은 자기 기기의 전체 상태에서 바로 그린다(빠르게). 나머지는 공개 상태 + 내 손패.
  function publicOf(S) {
    const s = clone(S);
    s.counts = {};
    (S.players || []).forEach(p => { s.counts[p.id] = (S.hands[p.id] || []).length; });
    delete s.hands;
    delete s.seqs;
    delete s.taxTaken;
    if (s.tax) s.tax = { step: s.tax.step, from: s.tax.from, to: s.tax.to, n: s.tax.n };
    if (s.revo) s.revo = { kind: s.revo.kind || null };
    if (s.draw) s.draw = { size: S.draw.deck.length, picks: S.draw.picks, hist: S.draw.hist, last: S.draw.last, pending: S.draw.pending, rno: S.draw.rno };
    return s;
  }
  function privateOf(S, id) {
    return {
      cards: (S.hands && S.hands[id]) || [],
      got: S.status === 'tax' && S.tax && S.tax.from === id ? S.tax.got : null,
      revo: S.status === 'revolution' && !!S.revo && S.revo.holder === id,
      taken: (S.status === 'tax' || S.status === 'play') && S.taxTaken && S.taxTaken[id] ? S.taxTaken[id] : null,
      rv: S.rv
    };
  }
  const R = () => (hosting && H ? publicOf(H) : pub);
  const M = () => (hosting && H ? privateOf(H, me) : mine) || { cards: [] };
  function actorOf(s) {
    if (!s) return null;
    if (s.status === 'revolution') return M().revo ? me : null;
    return D.actor(s);
  }

  // ---------- 방장: 판정과 기록 ----------
  function hostQueue(job) {
    hostChain = hostChain.then(job, job).catch(() => {});
    return hostChain;
  }
  async function writeAll(extra) {
    H.rv = (H.rv || 0) + 1;
    H.updatedAt = Date.now();
    const up = Object.assign({}, extra || {});
    up[P('full')] = { s: JSON.stringify(H) };
    up[P('pub')] = { s: JSON.stringify(publicOf(H)) };
    (H.players || []).forEach(p => { if (!p.bot) up[P('hands/' + p.id)] = { s: JSON.stringify(privateOf(H, p.id)) }; });
    up['lobby/' + code] = {
      code, host: me, hostName: (meta && meta.hostName) || myName || '',
      status: H.status, round: H.round || 0, n: (H.players || []).length, updatedAt: H.updatedAt
    };
    await net.update(up);
  }
  // 방장이 직접 하는 동작(시작, 봇, 내 차례 등)
  function hostApply(fn, quiet) {
    return hostQueue(async () => {
      if (!hosting || !H) return false;
      let next;
      try {
        next = fn(clone(H));
      } catch (e) {
        if (!quiet) toast(e.message || '할 수 없는 동작이에요');
        return false;
      }
      if (!next) return false;
      H = next;
      render();
      try { await writeAll(); } catch (e) { toast(errText(e)); }
      driveBots();
      return true;
    });
  }
  // 다른 사람의 요청 처리
  function cleanAction(a, uid) {
    if (!a || !['play', 'pass', 'tax', 'revo', 'pick'].includes(a.type)) throw new Error('알 수 없는 동작');
    const out = { type: a.type, id: uid };
    if (a.type === 'pick') out.idx = Number(a.idx);
    if (a.type === 'play' || a.type === 'tax') {
      if (!Array.isArray(a.cards) || a.cards.length > 30) throw new Error('카드가 이상해요');
      out.cards = a.cards.map(Number).filter(x => Number.isInteger(x) && x >= 1 && x <= 13);
    }
    if (a.type === 'revo') out.declare = !!a.declare;
    return out;
  }
  function processReqs(all) {
    if (!hosting || !H) return;
    for (const uid of Object.keys(all || {})) {
      const r = all[uid];
      if (!r || typeof r.seq !== 'number' || typeof r.a !== 'string') continue;
      const last = (H.seqs && H.seqs[uid]) || 0;
      if (r.seq <= last || inflight[uid] === r.seq) continue;
      inflight[uid] = r.seq;
      hostQueue(async () => {
        if (!hosting || !H) return;
        const s = clone(H);
        s.seqs = s.seqs || {};
        if (r.seq <= (s.seqs[uid] || 0)) return;
        s.seqs[uid] = r.seq;
        let res;
        try {
          const n = D.apply(s, cleanAction(JSON.parse(r.a), uid));
          n.seqs = s.seqs;
          H = n;
          res = { seq: r.seq, ok: true };
        } catch (e) {
          H = s;
          res = { seq: r.seq, ok: false, msg: String((e && e.message) || '안 돼요').slice(0, 120) };
        }
        render();
        try { await writeAll({ [P('req/' + uid + '/res')]: res }); } catch (e) {}
        driveBots();
      });
    }
  }
  async function becomeHost() {
    if (hosting) return;
    hosting = true;
    let f = null;
    try { f = await net.get(P('full')); } catch (e) {}
    H = parse(f);
    if (!H) {
      hosting = false;
      toast('방 정보를 불러오지 못했어요');
      return;
    }
    hostUnsubs.push(net.watch(P('req'), v => processReqs(v || {}), () => {}));
    if (H.hostId && H.hostId !== me) {
      hostApply(s => { s.hostId = me; s.log = (s.log || []).concat([{ t: Date.now(), m: '방장이 ' + myName + '님으로 바뀌었어요' }]).slice(-40); return s; }, true);
    }
    render();
    driveBots();
  }
  function stopHost() {
    hostUnsubs.forEach(u => { try { u(); } catch (e) {} });
    hostUnsubs = [];
    hosting = false;
    H = null;
    inflight = {};
    clearTimeout(botTimer);
  }
  function syncHosting() {
    if (amHost() && !hosting) becomeHost();
    else if (!amHost() && hosting) stopHost();
  }
  function driveBots() {
    if (!hosting || !H) return;
    if (H.status === 'draw' && H.draw) {
      const bot = H.draw.pending.find(id => !(id in H.draw.picks) && (H.players.find(p => p.id === id) || {}).bot);
      if (!bot) return;
      const k = H.rv + ':pick:' + bot;
      if (botKey === k) return;
      botKey = k;
      clearTimeout(botTimer);
      botTimer = setTimeout(() => hostApply(s => (s.status === 'draw' && s.draw.pending.includes(bot) && !(bot in s.draw.picks)) ? D.apply(s, D.botAction(s, bot)) : null, true), 500 + Math.random() * 700);
      return;
    }
    if (H.status === 'drawn') {
      const k = H.rv + ':deal';
      if (botKey === k) return;
      botKey = k;
      clearTimeout(botTimer);
      botTimer = setTimeout(() => hostApply(s => s.status === 'drawn' ? D.apply(s, { type: 'deal' }) : null, true), 5000);
      return;
    }
    const who = D.actor(H);
    const p = who && (H.players || []).find(x => x.id === who);
    if (!p || !p.bot) return;
    const key = H.rv + ':' + who;
    if (botKey === key) return;
    botKey = key;
    clearTimeout(botTimer);
    botTimer = setTimeout(() => {
      hostApply(s => {
        if (D.actor(s) !== who) return null;
        return D.apply(s, D.botAction(s, who));
      }, true);
    }, 650 + Math.random() * 650);
  }

  // ---------- 내 동작 보내기 ----------
  async function act(a) {
    if (hosting) {
      const ok = await hostApply(s => D.apply(s, Object.assign({}, a, { id: me })));
      if (ok) sel = {};
      render();
      return;
    }
    const seq = Date.now();
    pending = { seq };
    render();
    try {
      await net.set(P('req/' + me), { seq, a: JSON.stringify(a) });
    } catch (e) {
      pending = null;
      toast(errText(e));
      render();
      return;
    }
    setTimeout(() => {
      if (pending && pending.seq === seq) {
        pending = null;
        render();
        toast('방장 기기의 대답이 늦어요. 방장 화면이 켜져 있는지 확인해 주세요');
      }
    }, 9000);
  }

  // ---------- 연결 ----------
  async function connect() {
    const cfg = window.FIREBASE_CONFIG;
    try {
      if (window.makeTestNet) net = await window.makeTestNet();
      else if (cfg && cfg.apiKey) net = await window.makeFirebaseNet(cfg);
      online = !!net;
    } catch (e) {
      console.error(e);
      net = null;
    }
    if (!net) {
      net = window.makeTreeNet({ shared: false, uid: 'me' });
      online = false;
      $('conn').textContent = '오프라인 연습 — 서버에 연결하지 못해서 이 기기에서 봇과만 할 수 있어요';
      $('joinBtn').disabled = true;
      $('codeIn').disabled = true;
      $('createBtn').textContent = '봇과 연습하기';
    } else {
      $('conn').textContent = '온라인 — 링크를 받은 친구들과 같은 판을 할 수 있어요';
      $('roomsBox').hidden = false;
      net.watchLobby(list => {
        rooms = list.filter(r => r && r.code && r.status !== 'closed' && Date.now() - (r.updatedAt || 0) < 12 * 3600e3).reverse();
        renderRooms();
      }, () => {});
      net.onConnected(c => {
        linkUp = c;
        if (c && code && wasMember) armPresence();
        if (code) render();
      });
    }
    me = net.uid;
    const target = pendingCode || (online ? ls.get('dal.room') : null);
    if (target && online) {
      $('codeIn').value = target;
      if (myName) {
        const ms = await net.get('rooms/' + target + '/members/' + me).catch(() => null);
        if (ms && ms.name) enter(target);
        else if (pendingCode) join(target);
      } else {
        $('nameIn').focus();
      }
    }
  }

  function renderRooms() {
    const ul = $('roomList');
    if (!rooms.length) {
      ul.innerHTML = '<li class="empty">아직 열린 방이 없어요. 새 방을 만들어 보세요.</li>';
      return;
    }
    ul.innerHTML = rooms.map(r => {
      const st = r.status === 'lobby' ? '모이는 중' : r.status === 'end' ? r.round + '판 끝' : r.round + '판 진행 중';
      return '<li><span class="rc">' + esc(r.code) + '</span><span class="ri">' + esc(r.hostName || '') + '님의 방 · ' + esc(st) + (r.n ? ' · ' + esc(r.n) + '명' : '') + '</span><button class="small" data-join="' + esc(r.code) + '">들어가기</button></li>';
    }).join('');
  }

  // ---------- 방 만들기 / 들어가기 / 나가기 ----------
  async function createRoom() {
    if (!net) { toast('아직 서버에 연결하는 중이에요. 잠시 뒤 다시 눌러 주세요'); return; }
    if (!needName()) return;
    $('createBtn').disabled = true;
    try {
      let c = null;
      for (let i = 0; i < 6 && !c; i++) {
        const t = genCode();
        const m = await net.get('rooms/' + t + '/meta');
        if (!m) c = t;
      }
      if (!c) throw new Error('방 코드를 만들지 못했어요. 다시 눌러 주세요');
      const now = Date.now();
      await net.set('rooms/' + c + '/meta', { host: me, hostName: myName, createdAt: now });
      code = c;
      H = {
        v: 1, code: c, hostId: me, status: 'lobby', round: 0, players: [],
        bots: online ? [] : BOT_NAMES.slice(0, 3).map((n, i) => ({ id: 'bot-' + i, name: n, bot: true })),
        hands: {}, scores: {}, log: [], result: [], seqs: {}, rv: 0, createdAt: now
      };
      meta = { host: me, hostName: myName, createdAt: now };
      await net.set(P('members/' + me), { id: me, name: myName, joinedAt: now, online: true });
      await writeAll();
      H = null;
      enter(c);
    } catch (e) {
      code = null;
      H = null;
      toast(errText(e));
    } finally {
      $('createBtn').disabled = false;
    }
  }

  async function join(c) {
    c = String(c || '').trim().toUpperCase();
    if (!/^[A-Z]{4}$/.test(c)) { toast('방 코드는 영어 4글자예요'); return; }
    if (!net) { pendingCode = c; toast('서버에 연결되면 바로 들어갈게요'); return; }
    if (!needName()) return;
    try {
      const m = await net.get('rooms/' + c + '/meta');
      if (!m) { toast(c + ' 방을 찾을 수 없어요'); return; }
      const old = await net.get('rooms/' + c + '/members/' + me);
      await net.set('rooms/' + c + '/members/' + me, { id: me, name: myName, joinedAt: (old && old.joinedAt) || Date.now(), online: true });
      enter(c);
    } catch (e) {
      toast(errText(e));
    }
  }

  function armPresence() {
    if (!code || !online) return;
    net.update({ [P('members/' + me + '/online')]: true }).catch(() => {});
    net.onDisconnectUpdate(P('members/' + me), { online: false }).catch(() => {});
  }

  function stopListening() {
    unsubs.forEach(u => { try { u(); } catch (e) {} });
    unsubs = [];
    clearTimeout(loadTimer);
    stopHost();
  }

  function enter(c) {
    stopListening();
    code = c;
    meta = null; members = []; pub = null; mine = null;
    sel = {}; leaveArm = false; pending = null; leaving = false; wasMember = false;
    chatLog = []; chatSeen = {}; unread = 0; chatPrimed = false; renderChat(); tbSeen = null;
    if (online) ls.set('dal.room', c);
    try { if (online && location.hash !== '#' + c) location.hash = c; } catch (e) {}
    loadTimer = setTimeout(() => { if (!pub) notice('방 정보를 아직 불러오지 못했어요. 연결이 느린 것 같아요.'); }, 10000);
    unsubs.push(net.watch(P('meta'), v => {
      if (!v) { toast('방이 사라졌어요'); leaveLocal(); return; }
      meta = v;
      syncHosting();
      render();
    }, e => toast(errText(e))));
    unsubs.push(net.watch(P('members'), v => {
      members = Object.values(v || {}).filter(m => m && m.name).sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));
      const here = members.some(m => m.id === me);
      if (wasMember && !here && !leaving) {
        net.cancelDisconnect(P('members/' + me)).catch(() => {});
        toast('방에서 나가게 됐어요');
        leaveLocal();
        return;
      }
      if (here && !wasMember) { wasMember = true; armPresence(); }
      ingestChat();
      render();
    }, () => {}));
    unsubs.push(net.watch(P('pub'), v => {
      const n = parse(v);
      if (n) {
        pub = n;
        clearTimeout(loadTimer);
        if ($('noticeText').textContent.startsWith('방 정보를')) notice('');
      }
      render();
    }, e => toast(errText(e))));
    unsubs.push(net.watch(P('hands/' + me), v => { mine = parse(v); render(); }, () => {}));
    unsubs.push(net.watch(P('req/' + me), v => {
      if (!v || !v.res || !pending || v.res.seq !== pending.seq) return;
      pending = null;
      if (v.res.ok) sel = {};
      else toast(v.res.msg || '할 수 없는 동작이에요');
      render();
    }, () => {}));
    render();
  }

  function leaveLocal() {
    stopListening();
    code = null; meta = null; members = []; pub = null; mine = null; sel = {}; pending = null;
    ls.del('dal.room');
    try { if (location.hash) history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    render();
  }

  async function leave() {
    leaving = true;
    try {
      await net.cancelDisconnect(P('members/' + me)).catch(() => {});
      if (amHost()) {
        const heir = members.find(m => m.id !== me && m.online !== false);
        await hostChain;
        if (heir) await net.set(P('meta'), { host: heir.id, hostName: heir.name, createdAt: (meta && meta.createdAt) || Date.now() });
        else await net.remove('lobby/' + code);
      }
      await net.remove(P('members/' + me));
    } catch (e) {}
    leaveLocal();
  }

  // ---------- 그리기 ----------
  function render() {
    const inRoom = !!code;
    $('lobby').hidden = inRoom;
    $('roomView').hidden = !inRoom;
    $('roomChip').hidden = !inRoom;
    $('roomChipCode').textContent = code || '';
    $('chatBtn').hidden = !inRoom || !online;
    if (!inRoom) { $('chatPanel').hidden = true; chatOpen = false; }
    if (!inRoom) { document.title = baseTitle; return; }
    const v = $('roomView');
    const s = R();
    if (!s || !meta) { v.innerHTML = '<p class="hint">방을 불러오는 중…</p>'; return; }
    if (hosting && H) {
      const tk = (D.actor(H) || '') + '|' + H.status + '|' + (H.pile ? H.pile.length : 0) + '|' + (H.passStreak || 0) + '|' + (H.round || 0) + '|' + (H.tax ? H.tax.step : '');
      if (tk !== turnKey) { turnKey = tk; turnSince = Date.now(); autoArm = false; }
    }
    const pk = s.status + ':' + s.round + ':' + (s.tax ? s.tax.step : '');
    if (pk !== phaseKey) { phaseKey = pk; sel = {}; }
    document.title = (actorOf(s) === me ? '● 내 차례 — ' : '') + baseTitle;
    const x = $('hand') ? $('hand').scrollLeft : 0;
    v.innerHTML = (linkUp || !online ? '' : '<p class="hint warn">인터넷 연결이 끊겼어요. 다시 연결되면 이어서 할 수 있어요.</p>') + (s.status === 'lobby' ? waitHTML(s) : tableHTML(s));
    if ($('hand')) $('hand').scrollLeft = x;
    checkTaxFly(s);
  }

  // ---------- 세금 반환 모션: 바친 카드는 비밀, 돌려주는 카드만 건네는 순간 잠깐 모두에게 보여 준다 ----------
  // 방에 들어온 뒤 처음 본 기록은 그냥 넘기고(새로고침·중간 입장 때 다시 재생 안 함), 새로 생긴 기록만 재생한다.
  let tbSeen = null, flyQ = Promise.resolve();
  function checkTaxFly(s) {
    if (!s || !s.players) return;
    const tb = s.taxBack || [];
    const key = x => (s.round || 0) + ':' + x.step + ':' + x.from;
    if (tbSeen === null) { tbSeen = new Set(tb.map(key)); return; }
    tb.forEach(x => {
      const k = key(x);
      if (tbSeen.has(k)) return;
      tbSeen.add(k);
      const nm = id => esc(D.nameOf(s, id));
      const cap = '<b>' + (x.step === 'great' ? '대달무티 ' : '소달무티 ') + nm(x.from) + '</b> → ' + (x.step === 'great' ? '대노예 ' : '소노예 ') + nm(x.to) + '<small>세금 대신 돌려준 카드</small>';
      const job = { cards: (x.cards || []).slice(0, 4), from: x.from, to: x.to, cap };
      flyQ = flyQ.then(() => taxFly(job)).catch(() => {});
    });
  }
  function taxFly(job) {
    return new Promise(done => {
      if (!code) return done();
      const el = document.createElement('div');
      el.className = 'fly';
      el.setAttribute('aria-live', 'polite');
      el.innerHTML = '<div class="flycap">' + job.cap + '</div><div class="flycards">' + job.cards.map(c =>
        '<div class="fc"><div class="card cback b"></div>' + cardHTML(c, ' data-f="1"') + '</div>').join('') + '</div>';
      document.body.appendChild(el);
      const w = el.offsetWidth, h = el.offsetHeight;
      const ctr = node => { if (!node) return null; const r = node.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
      const seat = id => document.querySelector('.seat[data-pid="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]');
      const mid = ctr(document.querySelector('.felt')) || { x: innerWidth / 2, y: innerHeight / 2 };
      mid.x = innerWidth / 2;
      mid.y = Math.max(h / 2 + 72, Math.min(innerHeight - h / 2 - 12, mid.y));
      const a = ctr(seat(job.from)) || mid, b = ctr(seat(job.to)) || mid;
      const at = (p, sc) => 'translate(' + Math.round(p.x - w / 2) + 'px,' + Math.round(p.y - h / 2) + 'px) scale(' + sc + ')';
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const frames = still
        ? [{ transform: at(mid, 1), opacity: 0 }, { transform: at(mid, 1), opacity: 1, offset: 0.1 }, { transform: at(mid, 1), opacity: 1, offset: 0.88 }, { transform: at(mid, 1), opacity: 0 }]
        : [{ transform: at(a, 0.3), opacity: 0 }, { transform: at(mid, 1.04), opacity: 1, offset: 0.16 }, { transform: at(mid, 1), opacity: 1, offset: 0.2 },
           { transform: at(mid, 1), opacity: 1, offset: 0.74 }, { transform: at(b, 0.28), opacity: 0 }];
      let over = false;
      const finish = () => { if (over) return; over = true; el.remove(); done(); };
      try {
        const an = el.animate(frames, { duration: 3800, easing: 'ease-in-out', fill: 'forwards' });
        an.onfinish = finish; an.oncancel = finish;
      } catch (e) { el.style.transform = at(mid, 1); }
      setTimeout(finish, 5000);
    });
  }

  function leaveBtn(s) {
    return '<button class="ghost small" data-act="leave">' + (leaveArm ? '정말 나갈까요? 한 번 더 누르세요' : '방 나가기') + '</button>';
  }

  function hostTakeoverBtn() {
    if (amHost() || !online) return '';
    const h = members.find(m => m.id === meta.host);
    const imMember = members.some(m => m.id === me);
    return imMember && (!h || h.online === false) ? '<button class="small" data-act="takehost">방장 연결이 끊겼어요 — 내가 방장 맡기</button>' : '';
  }

  function inviteLink() {
    return location.origin + location.pathname + '#' + code;
  }

  function waitHTML(s) {
    const host = amHost();
    const list = members.map(m => ({ id: m.id, name: m.name, off: m.online === false })).concat((s.bots || []).map(b => ({ id: b.id, name: b.name, bot: true })));
    const n = list.filter(p => !p.off).length;
    const items = list.map(p => {
      const tags = (p.id === meta.host ? '<span class="tag host">방장</span>' : '') + (p.id === me ? '<span class="tag you">나</span>' : '') + (p.bot ? '<span class="tag">봇</span>' : '') + (p.off ? '<span class="tag">연결 끊김</span>' : '');
      const kick = host && p.id !== me ? '<button class="ghost small" data-' + (p.bot ? 'unbot' : 'kick') + '="' + esc(p.id) + '">' + (p.bot ? '빼기' : '내보내기') + '</button>' : '';
      return '<li><span class="pn">' + esc(p.name) + '</span>' + tags + kick + '</li>';
    }).join('');
    const start = host
      ? '<button data-act="addbot"' + (n >= 8 ? ' disabled' : '') + '>봇 추가</button><button class="go" data-act="start"' + (n < 3 || n > 8 ? ' disabled' : '') + '>게임 시작 (' + n + '명)</button>'
      : '<p class="hint">방장이 시작하면 바로 카드가 나눠져요.</p>';
    const share = online
      ? '<div class="sharebox"><p class="hint">친구에게 이 링크를 보내면 바로 이 방으로 들어와요.</p><div class="linkrow"><code>' + esc(inviteLink()) + '</code><button class="small" data-act="copy">링크 복사</button></div></div>'
      : '<p class="hint">오프라인 연습 방이에요. 봇과 바로 시작할 수 있어요.</p>';
    return '<section class="wait">' +
      '<div class="codecard"><div><div class="lbl">방 코드</div><strong>' + esc(code) + '</strong></div>' + share + '</div>' +
      '<ol class="plist">' + items + '</ol>' +
      '<p class="hint">' + (n < 3 ? '3명 이상 모이면 시작할 수 있어요. 사람이 모자라면 봇을 넣으세요.' : '3~8명이 함께 할 수 있어요.') + (host ? ' 방장 화면이 꺼지면 게임이 멈추니, 방장은 화면을 켜 두세요.' : '') + '</p>' +
      '<div class="row">' + start + '</div>' +
      '<div class="row">' + hostTakeoverBtn() + leaveBtn(s) + '</div>' +
      '</section>';
  }

  function seatsHTML(s) {
    const n = s.players.length, act = actorOf(s);
    return '<ul class="seats">' + s.players.map((p, i) => {
      const r = D.role(i, n);
      const done = (s.finished || []).indexOf(p.id);
      const cnt = (s.counts && s.counts[p.id]) || 0;
      const mem = members.find(m => m.id === p.id);
      let st = '';
      if (s.status === 'draw') st = !s.draw.pending.includes(p.id) ? '확정' : (p.id in s.draw.picks ? '뽑음' : '고르는 중');
      else if (s.status === 'drawn') st = (s.draw.last[p.id] === J ? '광대' : s.draw.last[p.id]) + '';
      else if (s.status === 'end') st = ((s.result || []).indexOf(p.id) + 1) + '등';
      else if (done >= 0) st = (done + 1) + '등';
      else if (act === p.id || (s.status !== 'revolution' && D.actor(s) === p.id)) st = s.status === 'play' ? '차례' : '고르는 중';
      else if ((s.passed || []).includes(p.id)) st = '패스';
      const turn = s.status !== 'revolution' && D.actor(s) === p.id;
      const cls = ['seat', p.id === me ? 'me' : '', turn ? 'turn' : '', done >= 0 ? 'done' : ''].join(' ');
      const showRole = s.status === 'end' || s.status === 'draw' ? '' : '<span class="role ' + r.key + '">' + r.label + '</span>';
      const off = !p.bot && mem && mem.online === false ? ' · 연결 끊김' : '';
      return '<li class="' + cls + '" data-pid="' + esc(p.id) + '">' + showRole + '<span class="nm">' + esc(p.name) + '</span>' +
        '<span class="ln"><span>' + (s.status === 'draw' || s.status === 'drawn' ? (p.bot ? '봇' : '') + off.replace(' · ', p.bot ? ' · ' : '') : '<i class="mini"></i>' + (p.bot ? '봇 · ' : '') + cnt + '장' + off) + '</span><span class="st">' + st + '</span></span></li>';
    }).join('') + '</ul>';
  }

  function feltHTML(s) {
    const N = id => esc(D.nameOf(s, id));
    const act = actorOf(s);
    const pubAct = s.status === 'revolution' ? null : D.actor(s);
    let hostAuto = '';
    if (amHost() && H && Date.now() - turnSince >= 30000) {
      const real = D.actor(H);
      const rp = real && H.players.find(p => p.id === real);
      const who = s.status === 'revolution' ? '고르는 사람' : N(real) + '님';
      if (rp && !rp.bot && real !== me) hostAuto = '<p><button class="ghost small" data-act="auto">' + (autoArm ? '한 번 더 누르면 ' + who + ' 대신 둬요' : who + '이 30초 넘게 고민 중 · 대신 두기') + '</button></p>';
    }

    if (s.status === 'draw') {
      const d = s.draw;
      const mineP = d.pending.includes(me), picked = me in d.picks;
      const takenBy = {};
      Object.keys(d.picks).forEach(id => { takenBy[d.picks[id]] = id; });
      const can = mineP && !picked && !pending;
      const cells = [];
      for (let i = 0; i < d.size; i++) {
        const who = takenBy[i];
        if (who) cells.push('<div class="dcard taken' + (who === me ? ' mine' : '') + '"><span>' + esc(D.nameOf(s, who).slice(0, 2)) + '</span></div>');
        else cells.push('<button class="dcard" data-pick="' + i + '"' + (can ? '' : ' disabled') + ' aria-label="카드 ' + (i + 1) + '번"></button>');
      }
      const head = d.rno > 1 ? '같은 숫자가 나왔어요! ' + d.pending.map(N).join(', ') + '님 다시 뽑기' : '카드를 한 장씩 뽑아 첫 신분을 정해요';
      const line = mineP ? (picked ? '다른 사람이 다 뽑으면 한꺼번에 공개돼요' : '<b>마음에 드는 카드를 한 장 고르세요</b>') : '다른 사람이 뽑는 중이에요';
      return '<div><h3>' + head + '</h3><p>숫자가 작을수록 높은 신분이에요 · 광대는 13</p><p class="who">' + line + '</p><div class="dgrid">' + cells.join('') + '</div></div>';
    }

    if (s.status === 'drawn') {
      const n = s.players.length;
      const list = s.players.map((p, i) => '<li><span class="pos">' + (i + 1) + '</span>' + cardHTML(s.draw.last[p.id], ' style="width:34px;flex:none"') + '<span>' + N(p.id) + ' <span class="role ' + D.role(i, n).key + '">' + D.role(i, n).label + '</span></span></li>').join('');
      return '<div><h3>뽑기 결과</h3><ol class="res drawres">' + list + '</ol>' +
        (amHost() ? '<div class="row" style="justify-content:center"><button class="go" data-act="deal">카드 나누기</button></div><p>5초 뒤 자동으로 카드를 나눠요</p>' : '<p>곧 카드를 나눠요</p>') + '</div>';
    }

    if (s.status === 'revolution') {
      if (act === me) {
        const idx = s.players.findIndex(p => p.id === me);
        const greater = idx === s.players.length - 1;
        return '<div><h3>광대 두 장이 손에 들어왔어요!</h3><p>' + (greater ? '대노예인 지금 선언하면 <b>대혁명</b> — 신분이 통째로 뒤집히고 세금도 없어요.' : '혁명을 선언하면 이번 판은 세금이 없어요. 대신 광대 두 장을 들고 있다는 게 모두에게 알려져요.') + '</p>' +
          '<div class="row" style="justify-content:center"><button class="go" data-act="revo-yes"' + (pending ? ' disabled' : '') + '>' + (greater ? '대혁명 선언' : '혁명 선언') + '</button><button data-act="revo-no"' + (pending ? ' disabled' : '') + '>조용히 넘어가기</button></div></div>';
      }
      return '<div><h3>잠깐!</h3><p>광대 두 장을 받은 사람이 혁명을 일으킬지 고르고 있어요.</p>' + hostAuto + '</div>';
    }

    if (s.status === 'tax') {
      const t = s.tax;
      const label = t.step === 'great' ? '대달무티' : '소달무티';
      if (t.from === me) {
        const got = M().got || [];
        return '<div><h3>세금을 받았어요</h3><p>' + N(t.to) + '님이 바친 카드:</p><div class="trick">' + got.map(r => cardHTML(r)).join('') + '</div>' +
          '<p>아래 손패에서 돌려줄 카드 <b>' + t.n + '장</b>을 고르세요. 아무 카드나 괜찮아요.</p><p class="note">돌려주는 카드는 건네줄 때 모두에게 잠깐 보여요</p></div>';
      }
      return '<div><h3>세금 걷는 중</h3><p>' + label + ' ' + N(t.from) + '님이 ' + N(t.to) + '님께 돌려줄 카드 ' + t.n + '장을 고르고 있어요.</p><p class="note">바친 카드는 비밀, 돌려주는 카드는 건네줄 때 잠깐 보여요</p>' +
        ((M().taken || []).length ? '<div class="takenbig"><p>내가 바친 카드 · 나만 보여요</p><div class="trick sm">' + M().taken.map(r => cardHTML(r)).join('') + '</div></div>' : '') + hostAuto + '</div>';
    }

    if (s.status === 'end') {
      const res = s.result || [];
      const n = res.length;
      const list = res.map((id, i) => '<li><span class="pos">' + (i + 1) + '</span><span>' + N(id) + ' <span class="role ' + D.role(i, n).key + '">다음 판 ' + D.role(i, n).label + '</span></span><span class="pt">+' + (n - 1 - i) + ' · 합계 ' + ((s.scores || {})[id] || 0) + '점</span></li>').join('');
      const newcomers = members.filter(m => m.online !== false && !s.players.some(p => p.id === m.id));
      const gone = s.players.filter(p => !p.bot && !members.some(m => m.id === p.id && m.online !== false));
      const next = amHost()
        ? '<div class="row" style="justify-content:center"><button data-act="addbot">봇 추가</button><button class="go" data-act="start">다음 판 시작</button></div>'
        : '<p>방장이 다음 판을 시작하면 이어서 해요.</p>';
      const extra = (newcomers.length ? '<p>다음 판부터 함께: ' + newcomers.map(m => esc(m.name)).join(', ') + '</p>' : '') +
        (gone.length ? '<p>나갔거나 연결이 끊긴 사람(다음 판에서 빠져요): ' + gone.map(p => esc(p.name)).join(', ') + '</p>' : '') +
        (amHost() && (s.bots || []).length ? '<p>' + s.bots.map(b => '<button class="ghost small" data-unbot="' + esc(b.id) + '">' + esc(b.name) + ' 빼기</button>').join(' ') + '</p>' : '');
      return '<div><h3>' + s.round + '판 결과</h3><ol class="res">' + list + '</ol>' + extra + next + '</div>';
    }

    const turnLine = pubAct === me ? '<b>내 차례</b>예요' : '<b>' + N(pubAct) + '</b>님 차례';
    const pileHTML = (all, old) => {
      const pile = all.slice(-7), n = pile.length, cw = Math.max(62, Math.min(104, innerWidth * 0.1)), step = Math.min(cw * 0.42, 220 / Math.max(1, n - 1));
      return '<div class="pile' + (old ? ' old' : '') + '">' + pile.map((g, i) => {
        const k = n - 1 - i;
        const dx = Math.round((i - (n - 1) / 2) * step), dy = -k * 5, r = k === 0 ? 0 : ((i * 37) % 9) - 4;
        return '<div class="pset" style="transform:translate(-50%,-50%) translate(' + dx + 'px,' + dy + 'px) rotate(' + r + 'deg);z-index:' + (i + 1) + (k ? ';filter:brightness(' + Math.max(0.8, 1 - k * 0.04).toFixed(2) + ')' : '') + '">' + g.cards.map(c => cardHTML(c)).join('') + '</div>';
      }).join('') + '</div>';
    };
    const playedLine = s.played ? '<p class="note">이번 판에 나온 카드 ' + s.played + '장</p>' : '';
    if (!s.trick) {
      const prev = s.pile && s.pile.length ? pileHTML(s.pile, true) + '<p class="note">지난 더미 · 모두 패스해서 정리됐어요</p>' : '';
      return '<div><p class="who">' + turnLine + '</p><h3>' + (pubAct === me ? '새로 시작하세요 — 같은 숫자를 원하는 만큼' : N(pubAct) + '님이 새로 시작해요') + '</h3>' + prev + hostAuto + '</div>';
    }
    const shown = s.pile && s.pile.length ? pileHTML(s.pile) : '<div class="trick">' + s.trick.cards.map(r => cardHTML(r)).join('') + '</div>';
    return '<div><p class="who"><b>' + N(s.trick.by) + '</b>님이 냄 · ' + turnLine + '</p>' + shown + playedLine +
      (s.trick.rank === 1 ? '<p>1(달무티)은 아무도 이길 수 없어요 — 모두 패스하면 새로 시작해요</p>' : '<p>다음은 <b>' + s.trick.count + '장</b>, <b>' + s.trick.rank + '보다 작은 숫자</b></p>') + hostAuto + '</div>';
  }

  function myHand() { return M().cards || []; }
  function cleanSel() {
    const c = D.counts(myHand());
    for (const r of Object.keys(sel)) {
      sel[r] = Math.min(sel[r], c[r] || 0);
      if (!sel[r]) delete sel[r];
    }
  }
  function selCards() {
    const out = [];
    Object.keys(sel).map(Number).sort((a, b) => a - b).forEach(r => { for (let i = 0; i < sel[r]; i++) out.push(r); });
    return out;
  }
  function mode(s) {
    s = s || R();
    if (!s) return '';
    if (s.status === 'play' && s.turn === me) return 'play';
    if (s.status === 'tax' && s.tax && s.tax.from === me) return 'tax';
    return '';
  }
  function playCheck(s) {
    const cards = selCards(), t = s.trick;
    if (!cards.length) return { ok: false, msg: t ? '<b>' + t.count + '장</b>, <b>' + t.rank + '보다 작은 숫자</b>를 고르거나 패스하세요' : '낼 카드를 고르세요' };
    const info = D.setInfo(cards);
    if (!info) return { ok: false, msg: '같은 숫자끼리만 낼 수 있어요 (광대는 함께 낼 수 있어요)' };
    if (t && info.count !== t.count) return { ok: false, msg: '<b>' + t.count + '장</b>을 내야 해요 (지금 ' + info.count + '장)' };
    if (t && info.rank >= t.rank) return { ok: false, msg: '<b>' + t.rank + '보다 작은 숫자</b>여야 해요' };
    return { ok: true, msg: '<b>' + esc(D.desc(cards)) + '</b> 낼 준비 완료' };
  }

  function mineHTML(s) {
    const isPlayer = s.players.some(p => p.id === me);
    if (!isPlayer) {
      return '<div class="mine"><div class="act"><span class="msg">관전 중이에요. 이번 판이 끝나면 다음 판부터 함께 해요.</span>' + leaveBtn(s) + '</div></div>';
    }
    if (s.status === 'draw' || s.status === 'drawn') {
      return '<div class="mine static"><div class="act"><span class="msg">' + (s.status === 'draw' ? '카드 뽑기 중이에요' : '곧 카드가 나눠져요') + '</span></div><div class="row" style="justify-content:flex-end">' + hostTakeoverBtn() + leaveBtn(s) + '</div></div>';
    }
    cleanSel();
    const hand = myHand();
    const c = D.counts(hand);
    const m = mode(s);
    const t = s.trick;
    const jest = c[J] || 0;
    const ranks = Object.keys(c).map(Number).sort((a, b) => a - b);
    const groups = ranks.map(r => {
      let dim = false;
      if (m === 'play' && t && r !== J) dim = !(r < t.rank && c[r] + jest >= t.count);
      if (m === 'play' && t && r === J) dim = !Object.keys(c).some(x => +x !== J && +x < t.rank && c[x] + jest >= t.count);
      const cls = (sel[r] ? ' on' : '') + (dim ? ' dim' : '');
      return '<button class="card r' + r + cls + '" data-r="' + r + '"' + (m ? '' : ' disabled') + ' aria-label="' + D.NAMES[r] + ' ' + (r === J ? '' : r) + ' ' + c[r] + '장">' +
        '<span class="n">' + (r === J ? '★' : r) + '</span><span class="cn">' + D.NAMES[r] + '</span><span class="x">×' + c[r] + '</span>' +
        (sel[r] ? '<span class="pk">' + sel[r] + '</span>' : '') + '</button>';
    }).join('');
    const wait = pending ? ' disabled' : '';
    let msg = '', btns = '', step = '';
    if (m === 'play') {
      const chk = playCheck(s);
      msg = pending ? '보내는 중…' : chk.msg;
      const base = Object.keys(sel).map(Number).find(r => r !== J);
      if (base) step = '<span class="step"><button data-step="-1" aria-label="한 장 빼기">−</button><button data-step="1" aria-label="한 장 더">+</button></span>';
      btns = '<button data-act="pass"' + (t && !pending ? '' : ' disabled') + '>패스</button><button class="go" data-act="play"' + (chk.ok && !pending ? '' : ' disabled') + '>내기</button>';
    } else if (m === 'tax') {
      const k = selCards().length;
      msg = pending ? '보내는 중…' : '돌려줄 카드 <b>' + s.tax.n + '장</b> 고르기 · 지금 ' + k + '장';
      btns = '<button class="go" data-act="give"' + (k === s.tax.n && !pending ? '' : ' disabled') + '>' + s.tax.n + '장 돌려주기</button>';
    } else if (s.status === 'play' && (s.finished || []).includes(me)) {
      msg = '손패를 다 털었어요 — ' + (s.finished.indexOf(me) + 1) + '등!';
    } else if (s.status === 'end') {
      msg = '이번 판 ' + ((s.result || []).indexOf(me) + 1) + '등';
    } else {
      msg = '다른 사람 차례예요. 카드를 미리 살펴보세요.';
    }
    const tk = M().taken || [];
    const takenTxt = tk.length ? '<span class="takenline">내가 바친 카드 ' + tk.map(r => cardHTML(r)).join('') + '<small>나만 보여요</small></span>' : '';
    return '<div class="mine"><div class="act"><span class="msg">' + msg + '</span>' + step + btns + '</div>' +
      (groups ? '<div class="hand" id="hand">' + groups + '</div>' : '') +
      '<div class="row" style="justify-content:' + (takenTxt ? 'space-between' : 'flex-end') + ';align-items:center">' + takenTxt + '<span class="row">' + hostTakeoverBtn() + leaveBtn(s) + '</span></div></div>';
  }

  function tableHTML(s) {
    const lg = (s.log || []).slice(-4).map(l => '<div>' + esc(l.m) + '</div>').join('');
    return '<section class="tbl">' + seatsHTML(s) + '<div class="felt">' + feltHTML(s) + '</div><div class="log" aria-live="polite">' + lg + '</div>' + mineHTML(s) + '</section>';
  }

  // ---------- 손패 고르기 ----------
  function tapCard(r) {
    const s = R();
    const m = mode(s);
    if (!m || pending) return;
    const c = D.counts(myHand());
    if (m === 'tax') {
      const k = selCards().length;
      if ((sel[r] || 0) < c[r] && k < s.tax.n) sel[r] = (sel[r] || 0) + 1;
      else delete sel[r];
    } else if (r === J) {
      sel[J] = ((sel[J] || 0) + 1) % ((c[J] || 0) + 1);
      if (!sel[J]) delete sel[J];
    } else if (sel[r]) {
      delete sel[r];
    } else {
      for (const k of Object.keys(sel)) if (+k !== J) delete sel[k];
      const t = s.trick;
      if (t) {
        sel[r] = Math.min(c[r], t.count);
        const short = t.count - sel[r];
        if (short > 0 && c[J]) sel[J] = Math.min(c[J], short);
        else delete sel[J];
      } else {
        sel[r] = c[r];
      }
    }
    render();
  }
  function stepSel(d) {
    const base = Object.keys(sel).map(Number).find(r => r !== J);
    if (!base) return;
    const c = D.counts(myHand());
    sel[base] = Math.max(1, Math.min(c[base], sel[base] + d));
    render();
  }

  // ---------- 버튼 ----------
  async function onAct(a) {
    const s = R();
    if (a === 'leave') {
      if (!leaveArm && s && s.status !== 'lobby' && s.status !== 'end' && s.players.some(p => p.id === me)) {
        leaveArm = true;
        render();
        setTimeout(() => { leaveArm = false; render(); }, 4000);
        return;
      }
      leave();
      return;
    }
    if (a === 'copy') {
      try { await navigator.clipboard.writeText(inviteLink()); toast('링크를 복사했어요. 단톡방에 붙여 넣으세요'); }
      catch (e) { toast('복사가 안 돼요. 링크를 길게 눌러 복사해 주세요'); }
      return;
    }
    if (a === 'takehost') {
      try { await net.set(P('meta'), { host: me, hostName: myName, createdAt: (meta && meta.createdAt) || Date.now() }); }
      catch (e) { toast('방장을 넘겨받지 못했어요. 방장 연결이 다시 살아났을 수 있어요'); }
      return;
    }
    if (a === 'start') {
      const humans = members.filter(m => m.online !== false).map(m => ({ id: m.id, name: m.name }));
      return hostApply(st => D.apply(st, { type: 'start', members: humans.concat(st.bots || []) }));
    }
    if (a === 'addbot') {
      return hostApply(st => {
        st.bots = st.bots || [];
        if (st.bots.length + members.length >= 8) throw new Error('최대 8명까지예요');
        const used = st.bots.map(b => b.name);
        const name = BOT_NAMES.find(n => !used.includes(n)) || '봇 ' + (st.bots.length + 1);
        st.bots.push({ id: 'bot-' + Math.random().toString(36).slice(2, 8), name, bot: true });
        return st;
      });
    }
    if (a === 'auto') {
      if (!autoArm) {
        autoArm = true;
        render();
        setTimeout(() => { autoArm = false; render(); }, 4000);
        return;
      }
      autoArm = false;
      return hostApply(st => {
        const who = D.actor(st);
        if (!who) return null;
        const n = D.apply(st, D.botAction(st, who));
        n.log = (n.log || []).concat([{ t: Date.now(), m: '(방장이 ' + D.nameOf(st, who) + '님 대신 두었어요)' }]).slice(-40);
        return n;
      });
    }
    if (a === 'deal') return hostApply(st => st.status === 'drawn' ? D.apply(st, { type: 'deal' }) : null);
    if (a === 'revo-yes' || a === 'revo-no') return act({ type: 'revo', declare: a === 'revo-yes' });
    if (a === 'pass') { sel = {}; return act({ type: 'pass' }); }
    if (a === 'play') return act({ type: 'play', cards: selCards() });
    if (a === 'give') return act({ type: 'tax', cards: selCards() });
  }

  // ---------- 채팅: 각자 자기 자리(members/<uid>/say)에 마지막 말을 남기고, 다들 그걸 모아 보여 준다 ----------
  function ingestChat() {
    const added = [];
    members.forEach(m => {
      const sy = m.say;
      if (!sy || typeof sy.t !== 'number' || typeof sy.text !== 'string') return;
      const key = m.id + ':' + sy.t;
      if (chatSeen[key]) return;
      chatSeen[key] = 1;
      added.push({ id: m.id, name: m.name, text: sy.text.slice(0, 120), t: sy.t });
    });
    if (!added.length) { chatPrimed = true; return; }
    chatLog = chatLog.concat(added).sort((x, y) => x.t - y.t).slice(-100);
    const fresh = chatPrimed ? added.filter(x => x.id !== me && Date.now() - x.t < 60000) : [];
    chatPrimed = true;
    if (fresh.length && !chatOpen) {
      unread += fresh.length;
      const f = fresh[fresh.length - 1];
      const b = $('bubble');
      b.textContent = f.name + ': ' + f.text;
      b.hidden = false;
      clearTimeout(ingestChat.h);
      ingestChat.h = setTimeout(() => { b.hidden = true; }, 4000);
    }
    renderChat();
  }
  function renderChat() {
    $('chatN').hidden = !unread;
    $('chatBtn').classList.toggle('has', unread > 0);
    $('chatN').textContent = unread > 9 ? '9+' : String(unread);
    const ul = $('chatList');
    if (!chatLog.length) { ul.innerHTML = '<p class="hint">아직 메시지가 없어요. 인사해 보세요!</p>'; return; }
    ul.innerHTML = chatLog.map(c => '<div class="msg2' + (c.id === me ? ' mine2' : '') + '"><span class="who2">' + esc(c.name) + '</span>' + esc(c.text) + '</div>').join('');
    if (chatOpen) ul.scrollTop = ul.scrollHeight;
  }
  function openChat(open) {
    chatOpen = open;
    $('chatPanel').hidden = !open;
    $('bubble').hidden = true;
    if (open) { unread = 0; renderChat(); $('chatList').scrollTop = $('chatList').scrollHeight; }
    else renderChat();
  }
  async function sendChat(text) {
    text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!text || !code || !net) return;
    if (Date.now() - lastSend < 800) { toast('조금 천천히 보내 주세요'); return; }
    lastSend = Date.now();
    try { await net.update({ [P('members/' + me + '/say')]: { text, t: Date.now() } }); }
    catch (e) { toast(errText(e)); }
  }
  $('chatQuick').innerHTML = QUICK.map(q => '<button type="button" data-q="' + esc(q) + '">' + esc(q) + '</button>').join('');
  $('chatQuick').addEventListener('click', e => { const b = e.target.closest('[data-q]'); if (b) sendChat(b.dataset.q); });
  $('chatForm').addEventListener('submit', e => { e.preventDefault(); const v = $('chatIn').value; $('chatIn').value = ''; sendChat(v); });
  $('chatBtn').addEventListener('click', () => openChat(!chatOpen));
  $('chatClose').addEventListener('click', () => openChat(false));
  $('bubble').addEventListener('click', () => openChat(true));
  // 방장: 오래 기다리는 차례가 생기면 '대신 두기'를 보여 주려고 가끔 다시 그린다
  setInterval(() => { if (hosting && H && code && Date.now() - turnSince >= 30000 && !document.querySelector('[data-act=auto]')) render(); }, 5000);

  // ---------- 장식용 부채꼴 카드 ----------
  $('fan').insertAdjacentHTML('beforeend', [0, 6, 4, 1, J].map((r, i) => {
    const st = ' style="transform:rotate(' + (i * 12 - 24) + 'deg) translateY(' + Math.abs(i - 2) * 8 + 'px)"';
    return r ? cardHTML(r, st) : '<div class="card cback"' + st + '></div>';
  }).join(''));

  // ---------- 이벤트 ----------
  $('nameIn').value = myName;
  $('nameIn').addEventListener('input', () => { myName = $('nameIn').value.trim().slice(0, 12); ls.set('dal.name', myName); });
  $('createBtn').addEventListener('click', createRoom);
  $('joinBtn').addEventListener('click', () => join($('codeIn').value));
  $('codeIn').addEventListener('keydown', e => { if (e.key === 'Enter') join($('codeIn').value); });
  $('home').addEventListener('click', () => { if (code) toast('방에서 나가려면 아래 ‘방 나가기’를 누르세요'); });
  $('roomList').addEventListener('click', e => { const b = e.target.closest('[data-join]'); if (b) join(b.dataset.join); });
  $('roomView').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.pick) { if (!pending) act({ type: 'pick', idx: +b.dataset.pick }); return; }
    if (b.dataset.r) return tapCard(+b.dataset.r);
    if (b.dataset.step) return stepSel(+b.dataset.step);
    if (b.dataset.act) return onAct(b.dataset.act);
    if (b.dataset.unbot) return hostApply(s => { s.bots = (s.bots || []).filter(x => x.id !== b.dataset.unbot); return s; });
    if (b.dataset.kick && amHost()) return net.remove(P('members/' + b.dataset.kick)).catch(err => toast(errText(err)));
  });
  addEventListener('keydown', e => {
    const s = R();
    if (!code || !s || e.target.tagName === 'INPUT') return;
    if (e.key === 'Enter' && mode(s) === 'play' && playCheck(s).ok && !pending) onAct('play');
  });
  addEventListener('hashchange', () => {
    const h = location.hash.slice(1).toUpperCase();
    if (!/^[A-Z]{4}$/.test(h) || h === code || !net) return;
    $('codeIn').value = h;
    if ($('nameIn').value.trim()) join(h);
    else $('nameIn').focus();
  });

  const h0 = location.hash.slice(1).toUpperCase();
  if (/^[A-Z]{4}$/.test(h0)) { pendingCode = h0; $('codeIn').value = h0; }
  render();
  connect();
}
