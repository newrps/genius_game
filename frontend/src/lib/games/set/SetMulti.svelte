<script lang="ts">
  // 멀티 결!합! — 2P 턴제. 둘 다 같은 시드로 같은 보드/덱 보여주고
  // 행동(합/결/패스)을 broadcast 해서 서로 동기화한다.
  import { onDestroy } from 'svelte';
  import { buildDeck, isHap, allHaps, type Card } from './Set.svelte';
  import { sndDeclare, sndGyul, sndCorrect, sndWrong, sndBonus, sndEnd } from '$lib/sound';
  import type { GameWs, Player, WsMsg } from '$lib/ws';

  export let ws: GameWs;
  export let you: string;
  export let players: Player[];
  export const capacity: number = 2;

  const TURN_SEC = 10;
  const DECLARE_SEC = 5;
  const TOTAL_TURNS = 10;

  // 시드 기반 결정적 RNG (mulberry32)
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

  // 룸 시드 가져오기
  const stateStore = ws.state;
  $: state = $stateStore;
  $: seed = state?.room?.seed ?? 0;

  let rng: (() => number) | null = null;
  let deck: Card[] = [];
  let board: Card[] = [];
  let foundHaps: Set<string> = new Set();
  let scores: Record<string, number> = {};
  let turnOrder: string[] = [];
  let turn: string = '';
  let turnsRemaining = TOTAL_TURNS;
  let phase: 'wait' | 'turn' | 'declared' | 'between' | 'done' = 'wait';
  let timeLeft = 0;
  let selected: number[] = [];
  let highlight: number[] = [];
  let lastResult: { side: string; ok: boolean; cards: number[] } | null = null;
  let toast: { text: string; tone: 'good' | 'bad' | 'neutral' } | null = null;
  let toastT: ReturnType<typeof setTimeout> | null = null;
  let tickT: ReturnType<typeof setInterval> | null = null;

  $: ready = players.length >= 2;
  // 첫 입장자 = 진행자
  $: dealer = players.length > 0
    ? [...players].sort((a, b) => (a.joined_at ?? 0) - (b.joined_at ?? 0))[0].id
    : '';
  $: iAmDealer = dealer === you;
  $: oppId = players.find((p) => p.id !== you)?.id ?? '';
  $: oppName = players.find((p) => p.id !== you)?.name ?? '상대';
  $: myTurn = turn === you;

  function showToast(text: string, tone: 'good' | 'bad' | 'neutral') {
    toast = { text, tone };
    if (toastT) clearTimeout(toastT);
    toastT = setTimeout(() => (toast = null), 1800);
  }

  function hapKey(idx: number[]): string {
    return [...idx].sort((a, b) => a - b).join(',');
  }

  function dealBoard(): Card[] {
    if (!rng) return [];
    let b = deck.splice(0, 9);
    let safety = 5;
    while (allHaps(b).length === 0 && deck.length > 0 && safety-- > 0) {
      deck = shuffleSeeded([...deck, ...b], rng);
      b = deck.splice(0, 9);
    }
    return b;
  }

  // dealer가 시작 누르면 broadcast
  function startGame() {
    if (!iAmDealer) return;
    const order = [...players].sort((a, b) => (a.joined_at ?? 0) - (b.joined_at ?? 0)).map((p) => p.id);
    ws.send({ type: 'set_start', order, seed });
  }

  function initFromStart(order: string[], s: number) {
    rng = mulberry32(s || 1);
    deck = shuffleSeeded(buildDeck(), rng);
    board = dealBoard();
    foundHaps = new Set();
    scores = {};
    for (const id of order) scores[id] = 0;
    turnOrder = order;
    turn = order[0];
    turnsRemaining = TOTAL_TURNS;
    phase = 'turn';
    selected = [];
    highlight = [];
    lastResult = null;
    timeLeft = TURN_SEC;
    runTimer();
    showToast(`${getName(turn)} 차례`, 'neutral');
  }

  function getName(id: string): string {
    if (id === you) return '나';
    return players.find((p) => p.id === id)?.name ?? '상대';
  }

  function runTimer() {
    if (tickT) clearInterval(tickT);
    tickT = setInterval(() => {
      timeLeft -= 1;
      if (timeLeft <= 0) {
        if (tickT) clearInterval(tickT);
        timeLeft = 0;
        if (phase === 'turn' && myTurn) {
          // 시간초과 패스
          ws.send({ type: 'set_pass' });
          applyPass(you);
        } else if (phase === 'declared' && myTurn) {
          // 호명 시간초과 — 오답 처리
          submitHap([], false);
        }
      }
    }, 1000);
  }

  function declareHap() {
    if (!myTurn || phase !== 'turn') return;
    if (tickT) clearInterval(tickT);
    ws.send({ type: 'set_declare' });
    applyDeclare();
  }

  function applyDeclare() {
    phase = 'declared';
    selected = [];
    timeLeft = DECLARE_SEC;
    runTimer();
    sndDeclare();
    showToast(`${getName(turn)} 합! 외침`, 'neutral');
  }

  function onCardClick(idx: number) {
    if (!myTurn || phase !== 'declared') return;
    const at = selected.indexOf(idx);
    if (at >= 0) {
      selected = selected.filter((i) => i !== idx);
      return;
    }
    if (selected.length >= 3) return;
    selected = [...selected, idx];
    if (selected.length === 3) {
      const [a, b, c] = selected;
      const ok = isHap(board[a], board[b], board[c]);
      submitHap([a, b, c], ok);
    }
  }

  function submitHap(cards: number[], ok: boolean) {
    ws.send({ type: 'set_hap_result', cards, ok });
    applyHapResult(turn, cards, ok);
  }

  function applyHapResult(actor: string, cards: number[], ok: boolean) {
    if (tickT) clearInterval(tickT);
    let resultOk = ok;
    if (ok && cards.length === 3) {
      const key = hapKey(cards);
      if (foundHaps.has(key)) {
        scores[actor] = Math.max(0, (scores[actor] ?? 0) - 1);
        scores = { ...scores };
        showToast(`${getName(actor)} 이미 찾은 합 −1`, 'bad');
        sndWrong();
        resultOk = false;
      } else {
        foundHaps = new Set([...foundHaps, key]);
        scores[actor] = (scores[actor] ?? 0) + 1;
        scores = { ...scores };
        showToast(`${getName(actor)} 정답 +1 (${foundHaps.size}개째)`, 'good');
        sndCorrect();
      }
    } else {
      scores[actor] = Math.max(0, (scores[actor] ?? 0) - 1);
      scores = { ...scores };
      showToast(`${getName(actor)} 오답 −1`, 'bad');
      sndWrong();
    }
    lastResult = { side: actor, ok: resultOk, cards };
    selected = [];
    phase = 'between';
    setTimeout(() => {
      lastResult = null;
      nextTurn();
    }, 1400);
  }

  function declareGyul() {
    if (!myTurn || phase !== 'turn') return;
    if (tickT) clearInterval(tickT);
    const all = allHaps(board);
    const unfound = all.filter((h) => !foundHaps.has(hapKey(h)));
    if (unfound.length === 0) {
      // 정답 → 새 9장 결정 (RNG 진행)
      const newBoard = (() => {
        if (!rng) return [];
        deck = shuffleSeeded([...deck, ...board], rng);
        let nb = deck.splice(0, 9);
        let safety = 5;
        while (allHaps(nb).length === 0 && deck.length > 0 && safety-- > 0) {
          deck = shuffleSeeded([...deck, ...nb], rng);
          nb = deck.splice(0, 9);
        }
        return nb;
      })();
      ws.send({ type: 'set_gyul_result', ok: true, newBoardIds: newBoard.map((c) => c.id) });
      applyGyulResult(you, true, newBoard);
    } else {
      ws.send({ type: 'set_gyul_result', ok: false, hint: unfound[0] });
      applyGyulResult(you, false, null, unfound[0]);
    }
  }

  function applyGyulResult(actor: string, ok: boolean, newBoard: Card[] | null, hint?: number[]) {
    if (tickT) clearInterval(tickT);
    sndGyul();
    if (ok) {
      scores[actor] = (scores[actor] ?? 0) + 3;
      scores = { ...scores };
      showToast(`${getName(actor)} 결! 정답 +3 (찾은 합 ${foundHaps.size}개)`, 'good');
      setTimeout(() => sndBonus(), 250);
      if (newBoard && newBoard.length > 0) {
        board = newBoard;
        foundHaps = new Set();
      }
    } else {
      scores[actor] = Math.max(0, (scores[actor] ?? 0) - 1);
      scores = { ...scores };
      showToast(`${getName(actor)} 결! 오답 −1`, 'bad');
      setTimeout(() => sndWrong(), 250);
      if (hint) {
        highlight = hint;
        setTimeout(() => { highlight = []; }, 1500);
      }
    }
    phase = 'between';
    selected = [];
    setTimeout(() => {
      lastResult = null;
      nextTurn();
    }, 1700);
  }

  function applyPass(actor: string) {
    if (tickT) clearInterval(tickT);
    showToast(`${getName(actor)} 패스`, 'neutral');
    phase = 'between';
    setTimeout(() => nextTurn(), 800);
  }

  function nextTurn() {
    turnsRemaining -= 1;
    if (turnsRemaining <= 0) {
      finish();
      return;
    }
    const idx = turnOrder.indexOf(turn);
    turn = turnOrder[(idx + 1) % turnOrder.length];
    phase = 'turn';
    timeLeft = TURN_SEC;
    runTimer();
  }

  function finish() {
    if (tickT) clearInterval(tickT);
    phase = 'done';
    setTimeout(() => sndEnd(), 200);
  }

  // dealer가 새로 시작 (gameover 후)
  function restart() {
    if (!iAmDealer) return;
    const order = [...players].sort((a, b) => (a.joined_at ?? 0) - (b.joined_at ?? 0)).map((p) => p.id);
    ws.send({ type: 'set_start', order, seed: seed + Math.floor(Math.random() * 1000) + 1 });
  }

  function handleMsg(msg: WsMsg) {
    if (!msg.from || msg.from === you) return;
    if (msg.type === 'set_start') {
      initFromStart(msg.order, msg.seed);
    } else if (msg.type === 'set_declare') {
      applyDeclare();
    } else if (msg.type === 'set_hap_result') {
      applyHapResult(msg.from, msg.cards ?? [], !!msg.ok);
    } else if (msg.type === 'set_gyul_result') {
      if (msg.ok) {
        // 새 보드는 보낸 측 RNG 결과를 받아서 동기화
        // newBoardIds 로부터 카드 재구성
        const lookup = new Map<number, Card>();
        for (const c of buildDeck()) lookup.set(c.id, c);
        const nb = (msg.newBoardIds ?? []).map((id: number) => lookup.get(id)).filter(Boolean);
        // RNG 진행도 동기화 — 자체적으로 같은 횟수만큼 RNG advance (대략적 sync)
        if (rng) {
          // 상대가 한 만큼 RNG 진행 (구체적 횟수 모름 → 단순화: 우리 RNG 그대로 두고 board만 받아 적용)
          // 향후 라운드의 RNG sync를 위해 우리도 deck/rng 재구성: 새 보드 = msg.newBoardIds
          const allCards = buildDeck();
          const used = new Set([...nb.map((c: Card) => c.id), ...board.map((c: Card) => c.id)]);
          const remain = allCards.filter((c) => !used.has(c.id));
          // remain은 무작위 순서 — 둘 다 동일한 순서로 만들려면 시드 기반으로 섞기
          rng = mulberry32((seed + foundHaps.size + 7919) >>> 0);
          deck = shuffleSeeded(remain, rng);
        }
        board = nb;
        foundHaps = new Set();
        scores[msg.from] = (scores[msg.from] ?? 0) + 3;
        scores = { ...scores };
        showToast(`${getName(msg.from)} 결! 정답 +3`, 'good');
        phase = 'between';
        setTimeout(() => nextTurn(), 1700);
      } else {
        applyGyulResult(msg.from, false, null, msg.hint);
      }
    } else if (msg.type === 'set_pass') {
      applyPass(msg.from);
    }
  }

  const unsub = ws.messages.subscribe((arr) => {
    if (arr.length === 0) return;
    handleMsg(arr[arr.length - 1]);
  });
  onDestroy(() => {
    unsub();
    if (tickT) clearInterval(tickT);
    if (toastT) clearTimeout(toastT);
  });

  // 시각용 색
  const FG_COLORS = ['#e63946', '#ffd166', '#1e88e5'];
  const BG_FILLS = ['#111418', '#9aa3ad', '#f6f4ec'];

  $: timeWarn = timeLeft <= 3;
  $: roundsDone = TOTAL_TURNS - turnsRemaining;
  $: scoreMe = scores[you] ?? 0;
  $: scoreOpp = scores[oppId] ?? 0;
</script>

<div class="hap-multi">
  {#if !ready}
    <div class="waiting">
      <div class="spin">🎴</div>
      <p>상대 입장 대기 중…</p>
    </div>
  {:else if phase === 'wait'}
    <div class="waiting">
      <div class="spin">🎴</div>
      <p>플레이어 2명 입장 완료</p>
      {#if iAmDealer}
        <button class="primary" on:click={startGame}>게임 시작</button>
      {:else}
        <p class="hint">진행자가 시작할 때까지 대기 중…</p>
      {/if}
    </div>
  {:else}
    <div class="topbar">
      <div class="score me" class:active={myTurn && phase !== 'done'}>
        <div class="lbl">나</div>
        <div class="val">{scoreMe}</div>
      </div>
      <div class="middle">
        <div class="round">{roundsDone}/{TOTAL_TURNS} 턴 · 찾은 합 {foundHaps.size}</div>
        <div class="phase">
          {#if phase === 'turn'}
            {myTurn ? '내 차례' : `${oppName} 차례`}
          {:else if phase === 'declared'}
            ⚡ {myTurn ? '내가' : oppName + '이'} 합! 외침
          {:else if phase === 'between'}
            …
          {:else if phase === 'done'}
            게임 종료
          {/if}
        </div>
        {#if phase === 'turn' || phase === 'declared'}
          <div class="timer" class:warn={timeWarn}>{timeLeft}초</div>
        {/if}
      </div>
      <div class="score opp" class:active={!myTurn && phase !== 'done'}>
        <div class="lbl">{oppName}</div>
        <div class="val">{scoreOpp}</div>
      </div>
    </div>

    {#if toast}<div class="toast {toast.tone}">{toast.text}</div>{/if}

    <div class="play-area">
      <div class="board">
        {#each board as card, i (card.id)}
          {@const isSel = selected.includes(i)}
          {@const isHi = highlight.includes(i) || (lastResult && lastResult.cards.includes(i))}
          {@const tone = lastResult && lastResult.cards.includes(i) ? (lastResult.ok ? 'ok' : 'no') : ''}
          <button
            class="card"
            class:sel={isSel}
            class:hi={isHi}
            class:ok={tone === 'ok'}
            class:no={tone === 'no'}
            style="background: {BG_FILLS[card.bg]}; color: {card.bg === 2 ? '#333' : '#fff'};"
            on:click={() => onCardClick(i)}
            disabled={!myTurn || phase !== 'declared'}
          >
            <span class="num">{i + 1}</span>
            <svg class="symbol" viewBox="-50 -50 100 100">
              {#if card.shape === 0}
                <circle cx="0" cy="0" r="35" fill={FG_COLORS[card.fg]} />
              {:else if card.shape === 1}
                <polygon points="0,-38 33,22 -33,22" fill={FG_COLORS[card.fg]} />
              {:else}
                <rect x="-32" y="-32" width="64" height="64" rx="4" fill={FG_COLORS[card.fg]} />
              {/if}
            </svg>
          </button>
        {/each}
      </div>

      <aside class="found-panel">
        <h4>찾은 합 <span class="cnt">{foundHaps.size}</span></h4>
        {#if foundHaps.size === 0}
          <p class="empty">아직 없음</p>
        {:else}
          <ul>
            {#each [...foundHaps] as key, i}
              {@const idxs = key.split(',').map(Number)}
              <li>
                <span class="idx">#{i + 1}</span>
                {#each idxs as ix}
                  {@const c = board[ix]}
                  {#if c}
                    <span class="mini" style="background: {BG_FILLS[c.bg]};">
                      <span class="mn">{ix + 1}</span>
                      <svg viewBox="-50 -50 100 100">
                        {#if c.shape === 0}<circle cx="0" cy="0" r="35" fill={FG_COLORS[c.fg]} />
                        {:else if c.shape === 1}<polygon points="0,-38 33,22 -33,22" fill={FG_COLORS[c.fg]} />
                        {:else}<rect x="-32" y="-32" width="64" height="64" rx="4" fill={FG_COLORS[c.fg]} />{/if}
                      </svg>
                    </span>
                  {/if}
                {/each}
              </li>
            {/each}
          </ul>
        {/if}
      </aside>
    </div>

    <div class="controls">
      {#if phase === 'turn' && myTurn}
        <button class="hap-btn" on:click={declareHap}>합! 외치기</button>
        <button class="gyul-btn" on:click={declareGyul}>결! (합 없음)</button>
      {:else if phase === 'declared' && myTurn}
        <div class="prompt">3장 선택 ({selected.length}/3)</div>
      {:else}
        <div class="prompt">{oppName} 차례</div>
      {/if}
    </div>

    {#if phase === 'done'}
      <div class="result">
        <h3>
          {scoreMe > scoreOpp ? '🏆 승리!' : scoreMe < scoreOpp ? '😔 패배' : '🤝 무승부'}
        </h3>
        <p>나 {scoreMe} : {scoreOpp} {oppName}</p>
        {#if iAmDealer}
          <button class="primary" on:click={restart}>다시 하기</button>
        {:else}
          <p class="hint">진행자가 다시 시작할 때까지 대기</p>
        {/if}
      </div>
    {/if}
  {/if}
</div>

<style>
  .hap-multi { max-width: 760px; margin: 0 auto; }
  .waiting { text-align: center; padding: 60px 20px; background: rgba(255,255,255,0.04); border-radius: 14px; }
  .waiting .spin { font-size: 36px; }
  .waiting .hint { font-size: 12px; color: #8895a3; }
  .primary {
    background: #ff8a00; color: #0a0d11;
    border: none; border-radius: 10px;
    padding: 12px 28px; font-weight: 700; font-size: 16px;
    cursor: pointer; margin-top: 8px;
  }

  .topbar {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    gap: 12px;
    padding: 14px;
    background: rgba(255,255,255,0.04);
    border-radius: 12px;
    margin-bottom: 14px;
    align-items: center;
  }
  .score {
    padding: 8px 14px;
    border-radius: 10px;
    background: rgba(255,255,255,0.04);
    border: 2px solid transparent;
  }
  .score.me { text-align: left; }
  .score.opp { text-align: right; }
  .score.active { border-color: #ff8a00; background: rgba(255,138,0,0.1); }
  .score .lbl { font-size: 11px; color: #8895a3; }
  .score .val { font-size: 28px; font-weight: 800; color: #ffd166; font-variant-numeric: tabular-nums; }

  .middle { text-align: center; }
  .round { font-size: 11px; color: #8895a3; }
  .phase { font-size: 14px; font-weight: 600; margin: 2px 0; }
  .timer { font-size: 22px; font-weight: 800; color: #ffd166; }
  .timer.warn { color: #ff6b6b; animation: pulse 0.5s infinite; }
  @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.4; } }

  .toast {
    position: fixed; top: 80px; left: 50%;
    transform: translateX(-50%);
    padding: 10px 22px; border-radius: 10px;
    font-weight: 700; z-index: 50;
  }
  .toast.good { background: rgba(62,207,142,0.95); color: #0a0d11; }
  .toast.bad { background: rgba(232,69,69,0.95); color: #fff; }
  .toast.neutral { background: rgba(255,209,102,0.95); color: #0a0d11; }

  .play-area {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 200px;
    gap: 14px;
    align-items: start;
  }
  .board { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
  .card {
    aspect-ratio: 1 / 1;
    border: 3px solid rgba(0,0,0,0.4);
    border-radius: 10px;
    padding: 0;
    cursor: pointer;
    position: relative;
    overflow: hidden;
  }
  .card:not(:disabled):hover { border-color: #ff8a00; }
  .card.sel { border-color: #ff8a00; box-shadow: 0 0 0 3px rgba(255,138,0,0.45); }
  .card.hi { border-color: #ffd166; }
  .card.ok { border-color: #3ecf8e; box-shadow: 0 0 0 4px rgba(62,207,142,0.5); }
  .card.no { border-color: #e84545; box-shadow: 0 0 0 4px rgba(232,69,69,0.5); }
  .card .num { position: absolute; top: 4px; left: 8px; font-size: 12px; font-weight: 800; opacity: 0.7; }
  .card .symbol { width: 70%; height: 70%; display: block; margin: auto; padding-top: 15%; }

  .found-panel {
    background: rgba(255,255,255,0.04);
    border-radius: 12px;
    padding: 12px 14px;
    max-height: 480px;
    overflow-y: auto;
  }
  .found-panel h4 {
    margin: 0 0 10px;
    font-size: 13px; color: #c0c8d2;
    display: flex; align-items: center; gap: 6px;
  }
  .found-panel h4 .cnt {
    background: #ff8a00; color: #0a0d11;
    font-size: 11px; padding: 1px 8px; border-radius: 999px; font-weight: 700;
  }
  .found-panel .empty { color: #6c7886; font-size: 12px; margin: 0; }
  .found-panel ul { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; }
  .found-panel li {
    display: flex; align-items: center; gap: 4px;
    padding: 4px;
    background: rgba(255,255,255,0.03);
    border-radius: 8px;
  }
  .found-panel .idx { font-size: 11px; color: #8895a3; min-width: 24px; }
  .found-panel .mini {
    width: 36px; height: 50px;
    border-radius: 4px;
    border: 1px solid rgba(0,0,0,0.4);
    position: relative; overflow: hidden;
    display: flex; align-items: center; justify-content: center;
  }
  .found-panel .mini .mn {
    position: absolute; top: 1px; left: 3px; font-size: 9px; font-weight: 700; opacity: 0.8; color: #fff;
  }
  .found-panel .mini svg { width: 65%; height: 70%; padding-top: 28%; }

  .controls { margin-top: 14px; text-align: center; min-height: 50px; }
  .hap-btn {
    background: linear-gradient(135deg, #ff6b6b, #e31837);
    color: #fff; border: none; border-radius: 12px;
    padding: 14px 32px; font-size: 18px; font-weight: 800; cursor: pointer;
    box-shadow: 0 4px 14px rgba(227,24,55,0.4);
  }
  .gyul-btn {
    background: linear-gradient(135deg, #66b3ff, #1e60c4);
    color: #fff; border: none; border-radius: 12px;
    padding: 14px 28px; font-size: 16px; font-weight: 800; cursor: pointer;
    margin-left: 8px;
    box-shadow: 0 4px 14px rgba(102,179,255,0.35);
  }
  .prompt { color: #c0c8d2; font-size: 14px; padding: 14px 0; }

  .result {
    text-align: center; padding: 22px; margin-top: 14px;
    background: rgba(255,255,255,0.05); border-radius: 14px;
  }
  .result h3 { margin: 0 0 6px; font-size: 24px; }

  @media (max-width: 720px) {
    .play-area { grid-template-columns: 1fr; }
    .found-panel { max-height: 200px; }
    .found-panel ul { flex-direction: row; flex-wrap: wrap; }
  }
</style>
