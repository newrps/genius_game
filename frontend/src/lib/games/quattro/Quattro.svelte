<script lang="ts">
  // 콰트로 (지니어스 룰) — 1:1 카드 게임
  // 카드: 1~6 × 4색(빨/파/노/초) = 24 + 0(블랙) 2장 = 26장
  // 후보 2 × 4장, 가상 관전자 6 × 3장
  // 매 턴: 자기 카드 1장 공개 + 관전자 1명과 교환 (이미 교환한 관전자 X, 공개 카드 교환 X)
  // 4턴 후 콰트로(4장 색·숫자 모두 다름) 평가
  import { onDestroy } from 'svelte';
  import type { GameWs, Player, WsMsg } from '$lib/ws';
  import { sndClick, sndDeclare, sndCorrect, sndWrong, sndBonus, sndEnd } from '$lib/sound';

  export let ws: GameWs;
  export let you: string;
  export let players: Player[];
  export const capacity: number = 2;

  type Color = 'red' | 'blue' | 'yellow' | 'green' | 'black';
  type Card = { color: Color; num: number; id: number };
  const COLOR_NAMES: Record<Color, string> = { red: '빨', blue: '파', yellow: '노', green: '초', black: '검' };
  const COLOR_HEX: Record<Color, string> = { red: '#e63946', blue: '#1e88e5', yellow: '#ffd166', green: '#3ecf8e', black: '#1a1d22' };

  function buildDeck(): Card[] {
    const d: Card[] = [];
    let id = 0;
    const cols: Color[] = ['red', 'blue', 'yellow', 'green'];
    for (const c of cols) for (let n = 1; n <= 6; n++) d.push({ color: c, num: n, id: id++ });
    d.push({ color: 'black', num: 0, id: id++ });
    d.push({ color: 'black', num: 0, id: id++ });
    return d;
  }

  function mulberry32(seed: number) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffleSeeded<T>(arr: T[], rng: () => number): T[] {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  const stateStore = ws.state;
  $: state = $stateStore;
  $: seed = state?.room?.seed ?? 0;

  // 양쪽 클라이언트가 시드로 동일한 분배 — 각 후보의 손패는 본인만 화면에 표시
  type Hand = { card: Card; revealed: boolean }[];
  let myHand: Hand = [];
  let oppHand: Hand = []; // revealed가 true인 카드만 실제 카드 표시
  let watchers: Card[][] = []; // 6 × 3
  let myTraded: Set<number> = new Set();
  let oppTraded: Set<number> = new Set();
  let turn: 'me' | 'opp' = 'me';
  let phase: 'wait' | 'play' | 'reveal-need' | 'swap-need' | 'done' = 'wait';
  let myRevealedThisTurn = false; // 이번 턴 카드 공개 했는가
  let pickedHandIdx: number | null = null; // 카드 교환 시 손에서 줄 카드
  let initialized = false;
  let winner: 'me' | 'opp' | 'draw' | null = null;
  let toast: { text: string; tone: 'good' | 'bad' | 'neutral' } | null = null;
  let toastT: ReturnType<typeof setTimeout> | null = null;

  $: ready = players.length >= 2;
  $: amFirst = (() => {
    const sorted = [...players].sort((a, b) => (a.joined_at ?? 0) - (b.joined_at ?? 0));
    return sorted[0]?.id === you;
  })();
  $: opp = players.find((p) => p.id !== you);
  $: oppName = opp?.name ?? '상대';
  // 직접 업데이트 — Svelte 반응형 dep 추적 신뢰 안 함
  let myTurn = false;
  function refreshMyTurn() {
    myTurn = initialized && phase === 'play' && turn === 'me';
  }
  $: debugInfo = (() => {
    const sorted = [...players].sort((a, b) => (a.joined_at ?? 0) - (b.joined_at ?? 0));
    const p0Info = sorted[0] ? `${sorted[0].id?.slice(0,4)}@${sorted[0].joined_at ?? 'undef'}` : 'NONE';
    const p1Info = sorted[1] ? `${sorted[1].id?.slice(0,4)}@${sorted[1].joined_at ?? 'undef'}` : 'NONE';
    return `you=${you?.slice(0,4)} P0=${p0Info} P1=${p1Info} amFirst=${amFirst} turn=${turn} myTurn=${myTurn}`;
  })();

  $: if (ready && !initialized && seed) {
    initFromSeed(seed);
    initialized = true;
    refreshMyTurn();
  }

  function initFromSeed(s: number) {
    const rng = mulberry32(s || 1);
    const shuffled = shuffleSeeded(buildDeck(), rng);
    // 처음 4장은 amFirst(P0), 다음 4장은 P1, 나머지 18장은 6 × 3 watchers
    const p0 = shuffled.slice(0, 4);
    const p1 = shuffled.slice(4, 8);
    const wAll = shuffled.slice(8, 26);
    const ws6: Card[][] = [];
    for (let i = 0; i < 6; i++) ws6.push(wAll.slice(i * 3, i * 3 + 3));

    if (amFirst) {
      myHand = p0.map((c) => ({ card: c, revealed: false }));
      oppHand = p1.map((c) => ({ card: c, revealed: false }));
    } else {
      myHand = p1.map((c) => ({ card: c, revealed: false }));
      oppHand = p0.map((c) => ({ card: c, revealed: false }));
    }
    watchers = ws6;
    myTraded = new Set();
    oppTraded = new Set();
    turn = 'me'; // amFirst가 P0 → 양쪽 입장에서 'me'를 turn 시작자로 본 후 초기 turn 결정
    // 실제 P0가 선공: amFirst라면 myTurn, 아니라면 oppTurn
    turn = amFirst ? 'me' : 'opp';
    phase = 'play';
    myRevealedThisTurn = false;
    pickedHandIdx = null;
    winner = null;
    refreshMyTurn();
    showToast(amFirst ? '내가 선공' : '상대 선공', 'neutral');
  }

  function showToast(text: string, tone: 'good' | 'bad' | 'neutral') {
    toast = { text, tone };
    if (toastT) clearTimeout(toastT);
    toastT = setTimeout(() => (toast = null), 1800);
  }

  // ----- 턴 액션 -----

  function revealCard(idx: number) {
    if (!myTurn || phase !== 'play' || myRevealedThisTurn) return;
    if (myHand[idx].revealed) return;
    sndDeclare();
    ws.send({ type: 'q_reveal', idx });
    applyReveal('me', idx);
  }

  function pickGiveCard(idx: number) {
    if (!myTurn || !myRevealedThisTurn || pickedHandIdx !== null) return;
    if (myHand[idx].revealed) return; // 공개 카드 X
    sndClick();
    pickedHandIdx = idx;
  }

  function tradeWatcher(wIdx: number, watcherCardIdx: number) {
    if (!myTurn || !myRevealedThisTurn || pickedHandIdx === null) return;
    if (myTraded.has(wIdx)) return;
    sndCorrect();
    ws.send({ type: 'q_trade', wIdx, watcherCardIdx, handIdx: pickedHandIdx });
    applyTrade('me', wIdx, watcherCardIdx, pickedHandIdx);
  }

  function applyReveal(who: 'me' | 'opp', idx: number) {
    const hand = who === 'me' ? myHand : oppHand;
    if (idx < 0 || idx >= hand.length) return;
    hand[idx] = { ...hand[idx], revealed: true };
    if (who === 'me') {
      myHand = [...hand];
      myRevealedThisTurn = true;
    } else {
      oppHand = [...hand];
    }
  }

  function applyTrade(who: 'me' | 'opp', wIdx: number, wCardIdx: number, handIdx: number) {
    const hand = who === 'me' ? myHand : oppHand;
    const traded = who === 'me' ? myTraded : oppTraded;
    if (wIdx < 0 || wIdx >= watchers.length) return;
    if (traded.has(wIdx)) return;
    const wCard = watchers[wIdx][wCardIdx];
    const myCard = hand[handIdx].card;
    // 교환
    const newWatcher = watchers[wIdx].slice();
    newWatcher[wCardIdx] = myCard;
    const newWatchers = watchers.slice();
    newWatchers[wIdx] = newWatcher;
    watchers = newWatchers;
    const newHand = hand.slice();
    newHand[handIdx] = { card: wCard, revealed: false };
    if (who === 'me') {
      myHand = newHand;
      myTraded = new Set([...traded, wIdx]);
    } else {
      oppHand = newHand;
      oppTraded = new Set([...traded, wIdx]);
    }
    // 턴 종료
    if (who === 'me') {
      myRevealedThisTurn = false;
      pickedHandIdx = null;
    }
    nextTurn();
  }

  function nextTurn() {
    // 양쪽 4장 모두 공개되면 종료
    const myAllRev = myHand.every((c) => c.revealed);
    const oppAllRev = oppHand.every((c) => c.revealed);
    // 4번 다 했으면 (turn count) 종료 — 단순화: 양쪽 다 4번 turn 가지면 끝
    // 더 단순: myTraded.size + oppTraded.size = 8 또는 4턴 × 2
    if (myTraded.size >= 4 && oppTraded.size >= 4) {
      finalize();
      return;
    }
    turn = turn === 'me' ? 'opp' : 'me';
    myRevealedThisTurn = false;
    pickedHandIdx = null;
    refreshMyTurn();
  }

  function isQuattro(cards: Card[]): boolean {
    if (cards.length !== 4) return false;
    const colors = new Set(cards.map((c) => c.color));
    const nums = new Set(cards.map((c) => c.num));
    return colors.size === 4 && nums.size === 4;
  }
  function sumCards(cards: Card[]): number {
    return cards.reduce((s, c) => s + c.num, 0);
  }

  function finalize() {
    // 손패 모두 공개
    myHand = myHand.map((c) => ({ ...c, revealed: true }));
    oppHand = oppHand.map((c) => ({ ...c, revealed: true }));
    const myCards = myHand.map((c) => c.card);
    const oppCards = oppHand.map((c) => c.card);
    const myQ = isQuattro(myCards);
    const oppQ = isQuattro(oppCards);
    const myZero = myCards.some((c) => c.num === 0);
    const oppZero = oppCards.some((c) => c.num === 0);
    let result: 'me' | 'opp' | 'draw' = 'draw';

    // 0카드 룰: 0 가진 채로 상대가 콰트로면 무조건 패배
    if (oppQ && myZero && !myQ) result = 'opp';
    else if (myQ && oppZero && !oppQ) result = 'me';
    else if (myQ && !oppQ) result = 'me';
    else if (oppQ && !myQ) result = 'opp';
    else {
      // 합 비교
      const ms = sumCards(myCards);
      const os = sumCards(oppCards);
      if (ms > os) result = 'me';
      else if (os > ms) result = 'opp';
      else {
        // 동점: 최고 숫자
        const mh = Math.max(...myCards.map((c) => c.num));
        const oh = Math.max(...oppCards.map((c) => c.num));
        if (mh > oh) result = 'me';
        else if (oh > mh) result = 'opp';
      }
    }
    winner = result;
    phase = 'done';
    refreshMyTurn();
    if (result === 'me') {
      showToast('🏆 승리!', 'good');
      setTimeout(() => sndBonus(), 100);
    } else if (result === 'opp') {
      showToast('😔 패배', 'bad');
      setTimeout(() => sndWrong(), 100);
    } else {
      showToast('무승부', 'neutral');
    }
    setTimeout(() => sndEnd(), 600);
  }

  function handleMsg(msg: WsMsg) {
    if (!msg.from || msg.from === you) return;
    if (msg.type === 'q_reveal') {
      applyReveal('opp', msg.idx);
    } else if (msg.type === 'q_trade') {
      applyTrade('opp', msg.wIdx, msg.watcherCardIdx, msg.handIdx);
    } else if (msg.type === 'q_restart') {
      restart(true);
    }
  }

  const unsub = ws.messages.subscribe((arr) => {
    if (arr.length === 0) return;
    handleMsg(arr[arr.length - 1]);
  });
  onDestroy(() => {
    unsub();
    if (toastT) clearTimeout(toastT);
  });

  function restart(fromOpp = false) {
    if (!fromOpp) ws.send({ type: 'q_restart' });
    initialized = false;
    // 새 시드는 양쪽 동기화 필요 — 현재는 같은 seed 재사용 (간단화)
    if (seed) initFromSeed(seed + 1);
    initialized = true;
  }

  $: myCards = myHand.map((c) => c.card);
  $: myIsQuattro = phase === 'done' ? isQuattro(myCards) : false;
  $: oppCardsRev = oppHand.filter((c) => c.revealed).map((c) => c.card);
</script>

<div class="quattro">
  <div class="debug">{debugInfo}</div>
  {#if !ready || !initialized}
    <div class="waiting">
      <div class="spin">🎴</div>
      <p>{ready ? '카드 분배 중…' : '상대 입장 대기…'}</p>
      {#if ready && !initialized}
        <button class="primary" on:click={() => { initFromSeed(seed); initialized = true; }} style="margin-top: 14px">강제 초기화</button>
      {/if}
    </div>
  {:else}
    <div class="topbar">
      <div class="side me" class:active={myTurn}>
        <div class="lbl">나</div>
        <div class="hint">교환 {myTraded.size}/4</div>
      </div>
      <div class="middle">
        <div class="phase">
          {#if phase === 'play'}
            {#if myTurn}
              {!myRevealedThisTurn ? '내 차례 — 1장 공개' : pickedHandIdx === null ? '교환할 카드 선택' : '관전자 선택'}
            {:else}
              상대 차례
            {/if}
          {:else if phase === 'done'}
            결과
          {/if}
        </div>
      </div>
      <div class="side opp" class:active={!myTurn && phase !== 'done'}>
        <div class="lbl">{oppName}</div>
        <div class="hint">교환 {oppTraded.size}/4</div>
      </div>
    </div>

    {#if toast}<div class="toast {toast.tone}">{toast.text}</div>{/if}

    <!-- 가상 관전자 6명 -->
    <div class="watchers">
      {#each watchers as wcards, wIdx}
        {@const traded = myTraded.has(wIdx)}
        <div class="watcher" class:traded class:swappable={myTurn && myRevealedThisTurn && pickedHandIdx !== null && !traded}>
          <div class="wlbl">관전자 {wIdx + 1}{traded ? ' ✓' : ''}</div>
          <div class="wcards">
            {#each wcards as c, ci}
              <button
                class="card mini"
                style="background: {COLOR_HEX[c.color]}; color: {c.color === 'yellow' ? '#1a1d22' : '#fff'};"
                disabled={!myTurn || !myRevealedThisTurn || pickedHandIdx === null || traded}
                on:click={() => tradeWatcher(wIdx, ci)}
              >
                <span class="cnum">{c.num === 0 ? '0' : c.num}</span>
              </button>
            {/each}
          </div>
        </div>
      {/each}
    </div>

    <!-- 상대 손패 (공개된 것만) -->
    <div class="hand opp-hand">
      <div class="lbl">{oppName} 카드</div>
      <div class="cards">
        {#each oppHand as c, i}
          {#if c.revealed}
            <span class="card" style="background: {COLOR_HEX[c.card.color]}; color: {c.card.color === 'yellow' ? '#1a1d22' : '#fff'};">
              <span class="cnum">{c.card.num === 0 ? '0' : c.card.num}</span>
            </span>
          {:else}
            <span class="card back">?</span>
          {/if}
        {/each}
      </div>
    </div>

    <!-- 내 손패 -->
    <div class="hand me-hand">
      <div class="lbl">내 카드</div>
      <div class="cards">
        {#each myHand as c, i}
          {@const isPicked = pickedHandIdx === i}
          <button
            class="card"
            class:revealed={c.revealed}
            class:picked={isPicked}
            style="background: {COLOR_HEX[c.card.color]}; color: {c.card.color === 'yellow' ? '#1a1d22' : '#fff'};"
            on:click={() => {
              if (!myRevealedThisTurn) revealCard(i);
              else if (!c.revealed) pickGiveCard(i);
            }}
            disabled={!myTurn || phase !== 'play'}
          >
            <span class="cnum">{c.card.num === 0 ? '0' : c.card.num}</span>
            {#if c.revealed}<span class="rev">↑</span>{/if}
          </button>
        {/each}
      </div>
    </div>

    {#if phase === 'done'}
      <div class="result">
        <h3>{winner === 'me' ? '🏆 승리!' : winner === 'opp' ? '😔 패배' : '🤝 무승부'}</h3>
        <p>
          내 4장 합 {sumCards(myCards)} {myIsQuattro ? '(콰트로!)' : ''} :
          {sumCards(oppHand.map((c) => c.card))} {isQuattro(oppHand.map((c) => c.card)) ? '(콰트로!)' : ''} 상대
        </p>
        {#if amFirst}<button class="primary" on:click={() => restart()}>다시</button>{:else}
          <p class="hint">선공이 다시 시작</p>
        {/if}
      </div>
    {/if}

    <details class="rules">
      <summary>룰</summary>
      <ul>
        <li>카드 26장: 1~6 × 4색 + 0(검) 2장. 각자 4장씩, 가상 관전자 6명에게 3장씩.</li>
        <li>매 턴: 자기 카드 1장 공개 → 자기 비공개 카드 1장 선택 → 교환 안 한 관전자의 카드와 1장 교환</li>
        <li>4번 교환 후 종료. <strong>콰트로</strong> = 4장 색·숫자 모두 다름.</li>
        <li>둘 다 콰트로: 합 큰 쪽 승, 같으면 최고 숫자 큰 쪽</li>
        <li>한쪽만 콰트로: 그쪽 승</li>
        <li>둘 다 미완성: 합 큰 쪽 승</li>
        <li><strong>0카드 룰</strong>: 자기가 0 가진 채 상대가 콰트로 완성 시 무조건 패배</li>
      </ul>
    </details>
  {/if}
</div>

<style>
  .quattro { max-width: 760px; margin: 0 auto; }
  .debug {
    background: rgba(255,209,102,0.12); color: #ffd166;
    font-family: ui-monospace, monospace;
    padding: 6px 10px; font-size: 10px; border-radius: 6px;
    margin-bottom: 8px; word-break: break-all;
  }
  .waiting { text-align: center; padding: 60px 20px; background: rgba(255,255,255,0.04); border-radius: 14px; }
  .waiting .spin { font-size: 36px; }
  .topbar { display: grid; grid-template-columns: 1fr auto 1fr; gap: 12px; padding: 12px; background: rgba(255,255,255,0.04); border-radius: 12px; margin-bottom: 14px; align-items: center; }
  .side { padding: 8px 12px; border: 2px solid transparent; border-radius: 10px; }
  .side.me { text-align: left; } .side.opp { text-align: right; }
  .side.active { border-color: #f59e0b; background: rgba(245,158,11,0.1); }
  .side .lbl { font-size: 11px; color: #8895a3; }
  .side .hint { font-size: 12px; color: #c0c8d2; }
  .middle { text-align: center; }
  .phase { font-size: 14px; font-weight: 700; }
  .toast { position: fixed; top: 80px; left: 50%; transform: translateX(-50%); padding: 10px 22px; border-radius: 10px; font-weight: 700; z-index: 50; }
  .toast.good { background: rgba(62,207,142,0.95); color: #0a0d11; }
  .toast.bad { background: rgba(232,69,69,0.95); color: #fff; }
  .toast.neutral { background: rgba(255,209,102,0.95); color: #0a0d11; }

  .watchers { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 14px; }
  .watcher { background: rgba(255,255,255,0.03); border-radius: 10px; padding: 8px; border: 2px solid transparent; transition: border-color 0.15s; }
  .watcher.traded { opacity: 0.55; }
  .watcher.swappable { border-color: #f59e0b; box-shadow: 0 0 0 2px rgba(245,158,11,0.2); }
  .wlbl { font-size: 11px; color: #8895a3; margin-bottom: 4px; text-align: center; }
  .wcards { display: flex; gap: 4px; justify-content: center; }

  .card {
    border: 2px solid rgba(0,0,0,0.4);
    border-radius: 6px;
    width: 44px; height: 60px;
    display: flex; align-items: center; justify-content: center;
    font-size: 22px; font-weight: 900;
    cursor: pointer;
    position: relative;
    padding: 0;
  }
  .card.mini { width: 36px; height: 50px; font-size: 18px; }
  .card:not(:disabled):hover { transform: translateY(-2px); }
  .card:disabled { cursor: default; }
  .card.back { background: linear-gradient(135deg, #7e57c2, #4527a0); color: #fff; cursor: default; }
  .card.revealed { box-shadow: 0 0 0 2px rgba(255,255,255,0.5); }
  .card.picked { box-shadow: 0 0 0 3px #ffd166; transform: translateY(-3px); }
  .card .rev { position: absolute; top: 1px; right: 3px; font-size: 10px; }

  .hand { background: rgba(255,255,255,0.03); border-radius: 10px; padding: 10px 12px; margin-bottom: 8px; }
  .hand .lbl { font-size: 11px; color: #8895a3; margin-bottom: 6px; }
  .hand .cards { display: flex; gap: 6px; flex-wrap: wrap; }
  .hand.me-hand .card { width: 56px; height: 78px; font-size: 28px; }

  .result { text-align: center; padding: 18px; background: rgba(255,255,255,0.05); border-radius: 14px; margin-top: 10px; }
  .result h3 { margin: 0 0 6px; }
  .primary { background: #f59e0b; color: #0a0d11; border: none; padding: 10px 24px; border-radius: 10px; font-weight: 700; cursor: pointer; }
  .hint { color: #8895a3; font-size: 12px; }

  .rules { background: rgba(255,255,255,0.03); border-radius: 10px; padding: 10px 14px; margin-top: 12px; font-size: 12px; color: #c0c8d2; }
  .rules summary { cursor: pointer; color: #8895a3; }
  .rules ul { margin: 8px 0 0 18px; padding: 0; }

  @media (max-width: 600px) {
    .watchers { grid-template-columns: repeat(2, 1fr); }
    .card.mini { width: 30px; height: 42px; font-size: 16px; }
    .hand.me-hand .card { width: 48px; height: 66px; font-size: 24px; }
  }
</style>
