// 달무티 규칙 엔진 — 화면과 저장소에 의존하지 않는 순수 함수
(function (root) {
  const JESTER = 13;
  const NAMES = ['', '달무티', '대주교', '시종장', '남작부인', '수녀원장', '기사', '재봉사', '석공', '요리사', '양치기', '광부', '농노', '광대'];

  function deck() {
    const d = [];
    for (let r = 1; r <= 12; r++) for (let i = 0; i < r; i++) d.push(r);
    d.push(JESTER, JESTER);
    return d;
  }

  function shuffle(a, rnd) {
    rnd = rnd || Math.random;
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  const sortHand = h => h.slice().sort((a, b) => a - b);
  const clone = s => JSON.parse(JSON.stringify(s));

  function counts(hand) {
    const c = {};
    for (const x of hand) c[x] = (c[x] || 0) + 1;
    return c;
  }

  // 신분 이름: 0번이 대달무티, 마지막이 대노예
  function role(idx, n) {
    if (idx === 0) return { key: 'gd', label: '대달무티' };
    if (idx === n - 1) return { key: 'gp', label: '대노예' };
    if (n >= 4 && idx === 1) return { key: 'ld', label: '소달무티' };
    if (n >= 4 && idx === n - 2) return { key: 'lp', label: '소노예' };
    return { key: 'mc', label: '평민' };
  }

  // 낸 카드 묶음 해석: 광대를 뺀 숫자가 한 종류여야 함. 광대만 내면 13
  function setInfo(cards) {
    if (!Array.isArray(cards) || !cards.length) return null;
    const ranks = new Set(cards.filter(c => c !== JESTER));
    if (ranks.size > 1) return null;
    const rank = ranks.size ? [...ranks][0] : JESTER;
    return { rank, count: cards.length, jesters: cards.filter(c => c === JESTER).length };
  }

  function desc(cards) {
    const info = setInfo(cards);
    if (!info) return '';
    if (info.rank === JESTER) return '광대 ×' + info.count;
    return info.rank + ' ×' + info.count + (info.jesters ? ' (광대 ' + info.jesters + ' 포함)' : '');
  }

  function nameOf(s, id) {
    const p = (s.players || []).find(x => x.id === id);
    return p ? p.name : '누군가';
  }

  function log(s, m) {
    s.log = (s.log || []).concat([{ t: Date.now(), m }]).slice(-40);
  }

  function isSubset(hand, cards) {
    const c = counts(hand);
    for (const x of cards) {
      if (!c[x]) return false;
      c[x]--;
    }
    return true;
  }

  function removeCards(hand, cards) {
    const h = hand.slice();
    for (const x of cards) {
      const i = h.indexOf(x);
      if (i < 0) throw new Error('손에 없는 카드예요');
      h.splice(i, 1);
    }
    return h;
  }

  const active = s => s.players.filter(p => !s.finished.includes(p.id));

  function nextActive(s, fromId) {
    const n = s.players.length;
    const idx = s.players.findIndex(p => p.id === fromId);
    for (let k = 1; k <= n; k++) {
      const p = s.players[(idx + k) % n];
      if (!s.finished.includes(p.id)) return p.id;
    }
    return null;
  }

  // 지금 행동해야 하는 사람
  function actor(s) {
    if (!s) return null;
    if (s.status === 'revolution') return s.revo && s.revo.holder;
    if (s.status === 'tax') return s.tax && s.tax.from;
    if (s.status === 'play') return s.turn;
    return null;
  }

  function startPlay(s) {
    s.status = 'play';
    s.trick = null;
    s.lastBy = null;
    s.passStreak = 0;
    s.passed = [];
    s.finished = [];
    s.tax = null;
    s.turn = s.players[0].id;
    log(s, nameOf(s, s.turn) + '님이 첫 패를 냅니다');
  }

  function takeBest(s, fromId, toId, n) {
    const h = sortHand(s.hands[fromId]);
    const give = h.slice(0, n);
    s.hands[fromId] = h.slice(n);
    s.hands[toId] = sortHand(s.hands[toId].concat(give));
    return give;
  }

  function beginTax(s) {
    const p = s.players, n = p.length;
    const gd = p[0].id, gp = p[n - 1].id;
    const got = takeBest(s, gp, gd, 2);
    // 노예가 빼앗긴 카드: 방장 기기에만 두고, 그 노예 본인의 손패 정보로만 보낸다
    s.taxTaken = {};
    s.taxTaken[gp] = got.slice();
    log(s, '대노예 ' + nameOf(s, gp) + '님이 대달무티 ' + nameOf(s, gd) + '님께 가장 좋은 카드 2장을 바쳤어요');
    let next = null;
    if (n >= 4) {
      const ld = p[1].id, lp = p[n - 2].id;
      const got2 = takeBest(s, lp, ld, 1);
      s.taxTaken[lp] = got2.slice();
      log(s, '소노예 ' + nameOf(s, lp) + '님이 소달무티 ' + nameOf(s, ld) + '님께 가장 좋은 카드 1장을 바쳤어요');
      next = { step: 'lesser', from: ld, to: lp, n: 1, got: got2 };
    }
    s.status = 'tax';
    s.tax = { step: 'great', from: gd, to: gp, n: 2, got, next };
    s.turn = null;
  }

  function membersCheck(s, members) {
    if (!['lobby', 'end'].includes(s.status)) throw new Error('지금은 새 판을 시작할 수 없어요');
    if (members.length < 3) throw new Error('3명 이상 모여야 시작할 수 있어요');
    if (members.length > 8) throw new Error('최대 8명까지 할 수 있어요');
  }

  // 첫 판: 각자 카드를 한 장씩 뽑아 신분을 정한다 (작은 숫자가 높은 신분, 광대는 13, 같으면 그 사람들끼리 다시 뽑기)
  function beginDraw(s, members, rnd) {
    s.players = members.map(m => ({ id: m.id, name: m.name, bot: !!m.bot }));
    s.scores = s.scores || {};
    s.players.forEach(p => { if (s.scores[p.id] == null) s.scores[p.id] = 0; });
    s.hands = {};
    s.trick = null; s.lastBy = null; s.passStreak = 0; s.passed = []; s.finished = []; s.tax = null; s.revo = null; s.turn = null;
    s.status = 'draw';
    s.draw = { deck: shuffle(deck(), rnd), picks: {}, hist: {}, last: {}, pending: s.players.map(p => p.id), rno: 1 };
    log(s, '— 첫 판 신분 정하기: 카드를 한 장씩 뽑아요 —');
  }

  function resolveDraw(s, rnd) {
    const d = s.draw;
    d.pending.forEach(id => {
      const v = d.deck[d.picks[id]];
      d.last[id] = v;
      d.hist[id] = (d.hist[id] || []).concat([v]);
    });
    log(s, d.pending.map(id => nameOf(s, id) + ' ' + (d.last[id] === JESTER ? '광대(13)' : d.last[id])).join(', '));
    const groups = {};
    s.players.forEach(p => { const k = JSON.stringify(d.hist[p.id] || []); (groups[k] = groups[k] || []).push(p.id); });
    const tied = [].concat(...Object.values(groups).filter(g => g.length > 1));
    if (tied.length) {
      d.deck = shuffle(deck(), rnd);
      d.picks = {};
      d.pending = s.players.map(p => p.id).filter(id => tied.includes(id));
      d.rno += 1;
      log(s, '같은 숫자! ' + d.pending.map(id => nameOf(s, id)).join(', ') + '님은 한 번 더 뽑아요');
      return;
    }
    const cmp = (a, b) => {
      const x = d.hist[a.id], y = d.hist[b.id];
      for (let i = 0; i < Math.max(x.length, y.length); i++) {
        if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
      }
      return 0;
    };
    s.players.sort(cmp);
    d.pending = [];
    d.picks = {};
    s.status = 'drawn';
    log(s, '대달무티는 ' + nameOf(s, s.players[0].id) + '님, 대노예는 ' + nameOf(s, s.players[s.players.length - 1].id) + '님!');
  }

  function dealRound(s, rnd) {
    const n = s.players.length;
    const d = shuffle(deck(), rnd);
    s.hands = {};
    s.players.forEach(p => { s.hands[p.id] = []; });
    d.forEach((c, i) => { s.hands[s.players[i % n].id].push(c); });
    s.players.forEach(p => { s.hands[p.id] = sortHand(s.hands[p.id]); });
    s.round = (s.round || 0) + 1;
    s.scores = s.scores || {};
    s.players.forEach(p => { if (s.scores[p.id] == null) s.scores[p.id] = 0; });
    s.trick = null; s.lastBy = null; s.passStreak = 0; s.passed = []; s.finished = []; s.tax = null; s.revo = null; s.turn = null;
    s.draw = null;
    s.pile = [];
    s.played = 0;
    s.taxBack = [];
    s.taxTaken = {};
    log(s, '— ' + s.round + '판 시작 —');
    const holder = s.players.find(p => s.hands[p.id].filter(c => c === JESTER).length === 2);
    if (holder) {
      s.status = 'revolution';
      s.revo = { holder: holder.id };
      log(s, '광대 두 장을 쥔 사람이 혁명을 일으킬지 고르는 중이에요');
    } else {
      beginTax(s);
    }
  }

  function startRound(s, members, rnd) {
    membersCheck(s, members);
    if (!(s.round > 0 && s.result && s.result.length)) { beginDraw(s, members, rnd); return; }
    const ids = members.map(m => m.id);
    const order = s.result.filter(id => ids.includes(id));
    for (const id of ids) if (!order.includes(id)) order.push(id);
    const byId = {};
    members.forEach(m => { byId[m.id] = m; });
    s.players = order.map(id => ({ id, name: byId[id].name, bot: !!byId[id].bot }));
    dealRound(s, rnd);
  }

  function endRound(s) {
    s.status = 'end';
    s.turn = null;
    s.trick = null;
    s.result = s.finished.slice();
    const n = s.result.length;
    s.result.forEach((id, i) => { s.scores[id] = (s.scores[id] || 0) + (n - 1 - i); });
    log(s, '판 끝! 대달무티는 ' + nameOf(s, s.result[0]) + '님, 대노예는 ' + nameOf(s, s.result[n - 1]) + '님');
  }

  function check(cond, msg) { if (!cond) throw new Error(msg); }

  // 액션을 적용한 새 상태를 돌려준다. 규칙에 어긋나면 Error를 던진다.
  function apply(state, a, rnd) {
    const s = clone(state);
    switch (a.type) {
      case 'start':
        startRound(s, a.members, rnd);
        return s;

      case 'pick': {
        check(s.status === 'draw' && s.draw, '지금은 카드를 뽑을 때가 아니에요');
        const d = s.draw;
        check(d.pending.includes(a.id), '이번에는 뽑을 차례가 아니에요');
        check(!(a.id in d.picks), '이미 한 장 뽑았어요');
        check(Number.isInteger(a.idx) && a.idx >= 0 && a.idx < d.deck.length, '없는 카드예요');
        check(!Object.values(d.picks).includes(a.idx), '이미 누가 뽑은 카드예요. 다른 카드를 골라 주세요');
        d.picks[a.id] = a.idx;
        if (d.pending.every(id => id in d.picks)) resolveDraw(s, rnd);
        return s;
      }

      case 'deal':
        check(s.status === 'drawn', '아직 카드를 나눌 수 없어요');
        dealRound(s, rnd);
        return s;

      case 'revo': {
        check(s.status === 'revolution' && s.revo && s.revo.holder === a.id, '혁명을 고를 차례가 아니에요');
        const n = s.players.length;
        const idx = s.players.findIndex(p => p.id === a.id);
        if (a.declare) {
          if (idx === n - 1) {
            s.players.reverse();
            s.revo.kind = 'greater';
            log(s, '대혁명! 대노예 ' + nameOf(s, a.id) + '님이 광대 두 장을 공개 — 이번 판은 신분이 뒤집히고 세금이 없어요');
          } else {
            s.revo.kind = 'normal';
            log(s, '혁명! ' + nameOf(s, a.id) + '님이 광대 두 장을 공개 — 이번 판은 세금이 없어요');
          }
          startPlay(s);
        } else {
          s.revo.kind = 'none';
          beginTax(s);
        }
        return s;
      }

      case 'tax': {
        check(s.status === 'tax' && s.tax && s.tax.from === a.id, '카드를 돌려줄 차례가 아니에요');
        check(Array.isArray(a.cards) && a.cards.length === s.tax.n, s.tax.n + '장을 골라 주세요');
        check(isSubset(s.hands[a.id], a.cards), '손에 없는 카드예요');
        s.hands[a.id] = removeCards(s.hands[a.id], a.cards);
        s.hands[s.tax.to] = sortHand(s.hands[s.tax.to].concat(a.cards));
        // 바친 카드(좋은 패)는 비밀, 돌려준 카드(나쁜 패)는 건네는 순간 모두에게 잠깐 보여 준다(화면 모션용 기록)
        const back = sortHand(a.cards);
        s.taxBack = (s.taxBack || []).concat([{ step: s.tax.step, from: a.id, to: s.tax.to, cards: back }]);
        log(s, nameOf(s, a.id) + '님이 ' + nameOf(s, s.tax.to) + '님께 카드 ' + a.cards.length + '장을 돌려줬어요');
        if (s.tax.step === 'great' && s.tax.next) {
          s.tax = s.tax.next;
        } else {
          startPlay(s);
        }
        return s;
      }

      case 'play': {
        check(s.status === 'play', '지금은 카드를 낼 수 없어요');
        check(s.turn === a.id, '내 차례가 아니에요');
        const info = setInfo(a.cards);
        check(info, '같은 숫자끼리만 낼 수 있어요 (광대는 아무 숫자로나 쓸 수 있어요)');
        check(isSubset(s.hands[a.id], a.cards), '손에 없는 카드예요');
        if (s.trick) {
          check(info.count === s.trick.count, s.trick.count + '장을 내야 해요');
          check(info.rank < s.trick.rank, s.trick.rank + '보다 작은 숫자를 내야 해요');
        }
        s.hands[a.id] = removeCards(s.hands[a.id], a.cards);
        if (!s.trick) s.pile = [];
        s.pile = (s.pile || []).concat([{ by: a.id, cards: sortHand(a.cards) }]).slice(-14);
        s.played = (s.played || 0) + a.cards.length;
        s.trick = { rank: info.rank, count: info.count, cards: sortHand(a.cards), by: a.id };
        s.lastBy = a.id;
        s.passStreak = 0;
        s.passed = [];
        log(s, nameOf(s, a.id) + ': ' + desc(a.cards));
        if (!s.hands[a.id].length) {
          s.finished.push(a.id);
          log(s, nameOf(s, a.id) + '님 손패 소진 — ' + s.finished.length + '등');
          const left = active(s);
          if (left.length <= 1) {
            if (left.length === 1) s.finished.push(left[0].id);
            endRound(s);
            return s;
          }
        }
        s.turn = nextActive(s, a.id);
        return s;
      }

      case 'pass': {
        check(s.status === 'play', '지금은 패스할 수 없어요');
        check(s.turn === a.id, '내 차례가 아니에요');
        check(s.trick, '새로 시작하는 사람은 패스할 수 없어요');
        s.passStreak = (s.passStreak || 0) + 1;
        s.passed = (s.passed || []).concat([a.id]);
        const need = active(s).filter(p => p.id !== s.lastBy).length;
        if (s.passStreak >= need) {
          const winner = s.lastBy;
          const leader = s.finished.includes(winner) ? nextActive(s, winner) : winner;
          log(s, '모두 패스 — ' + nameOf(s, winner) + '님의 패가 이겼어요');
          s.trick = null; s.lastBy = null; s.passStreak = 0; s.passed = [];
          s.turn = leader;
        } else {
          s.turn = nextActive(s, a.id);
        }
        return s;
      }
    }
    throw new Error('알 수 없는 동작');
  }

  // 컴퓨터 플레이어
  function botAction(s, id, rnd) {
    rnd = rnd || Math.random;
    const hand = s.hands[id] || [];
    const c = counts(hand);
    const jest = c[JESTER] || 0;
    const n = s.players.length;
    const idx = s.players.findIndex(p => p.id === id);

    if (s.status === 'draw') {
      const taken = Object.values(s.draw.picks);
      const free = [];
      for (let i = 0; i < s.draw.deck.length; i++) if (!taken.includes(i)) free.push(i);
      return { type: 'pick', id, idx: free[Math.floor(rnd() * free.length)] };
    }
    if (s.status === 'revolution') {
      return { type: 'revo', id, declare: idx === n - 1 || idx >= n / 2 };
    }
    if (s.status === 'tax') {
      const give = hand.filter(x => x !== JESTER).sort((a, b) => b - a).slice(0, s.tax.n);
      while (give.length < s.tax.n) give.push(JESTER);
      return { type: 'tax', id, cards: give };
    }
    if (s.status !== 'play' || s.turn !== id) return null;

    const ranks = Object.keys(c).map(Number).filter(r => r !== JESTER).sort((a, b) => b - a);
    if (!s.trick) {
      if (!ranks.length) return { type: 'play', id, cards: hand.slice() };
      const r = ranks[0];
      const cards = Array(c[r]).fill(r);
      if (ranks.length === 1 && jest) for (let i = 0; i < jest; i++) cards.push(JESTER);
      return { type: 'play', id, cards };
    }

    const need = s.trick.count, R = s.trick.rank;
    const opts = [];
    for (const r of ranks) {
      if (r >= R) continue;
      if (c[r] >= need) opts.push({ r, j: 0, breaks: c[r] > need });
      else if (c[r] + jest >= need) opts.push({ r, j: need - c[r], breaks: false });
    }
    if (!opts.length) return { type: 'pass', id };

    // 이 패로 손을 다 털 수 있으면 바로 낸다
    if (hand.length === need) return { type: 'play', id, cards: build(opts[0]) };
    const clean = opts.filter(o => o.j === 0 && !o.breaks);
    const noJ = opts.filter(o => o.j === 0);
    let pick = clean[0] || noJ[0] || null;
    if (!pick && hand.length <= 8) pick = opts[0];
    if (pick && pick.r <= 2 && hand.length > 7 && rnd() < 0.5) pick = null;
    if (!pick) return { type: 'pass', id };
    return { type: 'play', id, cards: build(pick) };

    function build(o) {
      const cards = [];
      for (let i = 0; i < need - o.j; i++) cards.push(o.r);
      for (let i = 0; i < o.j; i++) cards.push(JESTER);
      return cards;
    }
  }

  const api = { JESTER, NAMES, deck, shuffle, sortHand, counts, role, setInfo, desc, apply, botAction, actor, nameOf, active };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Dal = api;
})(typeof window !== 'undefined' ? window : globalThis);
